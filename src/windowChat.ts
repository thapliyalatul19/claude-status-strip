import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { linkBetween, openChecked, readCapped, resolveContained } from './safeio';
import { ContextInput, PROJECTS_ROOT, TurnUsage, fmtTokens, parseTurns, readTurns, windowFor } from './context';

/**
 * The Context chip for the chat in THIS VS Code window.
 *
 * Claude Code writes one small file per running session, ~/.claude/sessions/<process id>.json, with the session id and folder.
 * A chat opened in a VS Code window runs as a child of that window's extension host, so a session belongs to this window
 * when its process chain reaches this extension host's own process id. Only process ids are used for that (no command
 * lines, no names). A session started by another session, or run in print mode, is a helper and never takes the chip.
 * The chip follows the chat tab in front: a chat tab's label is the chat's title, which its transcript records.
 * Nothing here touches the network.
 */

export const SESSIONS_DIR = path.join(os.homedir(), '.claude', 'sessions');

/** Parent process id: a number; null = no such process; undefined = it cannot be read (so nothing may be guessed). */
export interface ProcTable {
  parent(pid: number): number | null | undefined;
  /** Is the process running? (no child process is started to ask) */
  alive?(pid: number): boolean;
  /** Table-backed systems only: ask for a fresh snapshot. False = none was started (one is running, or the last one is under 20 s old). */
  snapshot?(done: (ok: boolean) => void): boolean;
  /** Table-backed systems only: when the table in use was started (0 = none yet). Absent = a live source such as /proc. */
  tableAt?(): number | undefined;
}

export interface WindowChat {
  pid: number;
  sessionId: string;
  /** the NAME of the chat's folder only */
  folder: string;
  transcript: string | null;
  mtimeMs: number;
}

export interface WindowScan {
  /** unknown: a chat file exists but the process chain could not be read, and no chat was proven to belong to this window */
  state: 'ok' | 'unknown';
  /** newest transcript first */
  chats: WindowChat[];
  /** processes of this window that are not chats: started by a chat, or run in print mode */
  helpers: WindowChat[];
}

export interface ScanOpts {
  hostPid: number;
  sessionsDir?: string;
  projectsRoot?: string;
  procs: ProcTable;
  /** Remembers which chat belongs to which window, so the system is asked once per chat. Default: a fresh one per call. */
  resolver?: WindowResolver;
  /** false = do not match chats to windows: use the newest chat in the workspace folder(s). Default true. */
  matchWindow?: boolean;
  folders?: string[];
}

const MAX_SESSION_FILES = 400;
const MAX_PROJECT_DIRS = 300;
const MAX_HOPS = 40;
const SESSION_FILE_BYTES = 16 * 1024;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{7,63}$/;

type Reach = 'yes' | 'no' | 'gone' | 'unknown';

/** Walks up from `pid` to `host`; `via` collects the processes in between. */
function reaches(procs: ProcTable, pid: number, host: number, via: number[] = []): Reach {
  const seen = new Set<number>();
  let cur = pid;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const p = procs.parent(cur);
    if (p === undefined) return 'unknown';
    if (p === null) return hop === 0 ? 'gone' : 'no';
    if (p === host) return 'yes';
    if (p <= 1 || seen.has(p)) return 'no';
    seen.add(cur);
    via.push(p);
    cur = p;
  }
  return 'no';
}


type Verdict = 'yes' | 'no' | 'gone' | 'pending' | 'unknown';

const MAX_TRIES = 3;

/**
 * Decides once per chat whether it belongs to this window. A chat's parent never changes, so the answer is kept for the life
 * of the chat (key: process id + session id; a new process gets a new session file, so a reused process id is a new key).
 * The process table is asked for only when a live chat is seen that has no answer yet, at most every 20 s; after
 * 3 failed tries for one chat the resolver gives up and says "unknown" for it. A steady state starts no process at all.
 */
export class WindowResolver {
  private readonly known = new Map<string, boolean>();
  private readonly waiting = new Map<string, { since: number; fails: number }>();
  private readonly gaveUp = new Set<string>();
  private readonly now: () => number;
  private readonly via = new Map<string, number[]>();
  private readonly helpers = new Set<string>();
  /** the label of the chat tab that was last in front */
  focusLabel: string | null = null;

  constructor(private readonly o: { hostPid: number; procs: ProcTable; now?: () => number; onChange?: () => void }) {
    this.now = o.now ?? Date.now;
  }

  resolve(pid: number, sessionId: string): Verdict {
    const { procs, hostPid } = this.o;
    const key = pid + '|' + sessionId;
    if (procs.alive && !procs.alive(pid)) {
      this.known.delete(key); this.waiting.delete(key); this.gaveUp.delete(key); this.via.delete(key); this.helpers.delete(key);
      return 'gone';
    }
    const k = this.known.get(key);
    if (k !== undefined) return k ? 'yes' : 'no';
    if (this.gaveUp.has(key)) return 'unknown';
    const tableAt = procs.tableAt ? procs.tableAt() : undefined;
    if (tableAt === undefined) {
      // a live source (/proc): no launch, answer now
      const via: number[] = [];
      const r = reaches(procs, pid, hostPid, via);
      if (r === 'yes' || r === 'no') { this.known.set(key, r === 'yes'); this.via.set(key, via); }
      return r;
    }
    let w = this.waiting.get(key);
    if (!w) { w = { since: this.now(), fails: 0 }; this.waiting.set(key, w); }
    if (tableAt >= w.since) {
      const via: number[] = [];
      const r = reaches(procs, pid, hostPid, via);
      if (r === 'yes' || r === 'no') { this.known.set(key, r === 'yes'); this.via.set(key, via); this.waiting.delete(key); return r; }
      if (r === 'gone') { this.waiting.delete(key); return 'gone'; }
      return this.fail(key, w); // the table could not be read
    }
    if (procs.snapshot) {
      procs.snapshot((ok) => {
        if (!ok) for (const [kk, ww] of this.waiting) this.fail(kk, ww);
        if (this.o.onChange) this.o.onChange();
      });
    }
    return 'pending';
  }

  /** After resolve() said yes: was this session started through another session? Once a helper, always a helper. */
  isHelper(pid: number, sessionId: string, sessionPids: Set<number>): boolean {
    const key = pid + '|' + sessionId;
    if (!this.helpers.has(key) && (this.via.get(key) || []).some((p) => sessionPids.has(p))) this.helpers.add(key);
    return this.helpers.has(key);
  }

  private fail(key: string, w: { since: number; fails: number }): Verdict {
    w.fails++;
    w.since = this.now() + 1; // the next try needs a table taken after this failure
    if (w.fails >= MAX_TRIES) { this.waiting.delete(key); this.gaveUp.add(key); return 'unknown'; }
    return 'pending';
  }
}

function findTranscript(projectsRoot: string, sessionId: string, cwd: string): { file: string; mtimeMs: number } | null {
  const pbase = projectsRoot === PROJECTS_ROOT ? os.homedir() : path.dirname(projectsRoot);
  const tried = new Set<string>();
  const look = (d: string): { file: string; mtimeMs: number } | null => {
    if (tried.has(d)) return null;
    tried.add(d);
    const file = path.join(projectsRoot, d, sessionId + '.jsonl');
    const real = resolveContained(file, projectsRoot, pbase);
    if (!real) return null;
    try {
      const st = fs.statSync(real);
      return st.isFile() ? { file, mtimeMs: st.mtimeMs } : null;
    } catch {
      return null;
    }
  };
  const first = look(cwd.replace(/[^A-Za-z0-9]/g, '-'));
  if (first) return first;
  let names: string[] = [];
  try { names = fs.readdirSync(projectsRoot).slice(0, MAX_PROJECT_DIRS); } catch { /* none */ }
  for (const d of names) {
    const hit = look(d);
    if (hit) return hit;
  }
  return null;
}

function sameFolder(cwd: string, folder: string): boolean {
  const norm = (x: string): string => x.replace(/[\\/]+/g, '/').replace(/\/$/, '');
  const a = norm(cwd), b = norm(folder);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** The chats of this window, newest transcript first. */
export function scanWindowChats(o: ScanOpts): WindowScan {
  const dir = o.sessionsDir ?? SESSIONS_DIR;
  const projectsRoot = o.projectsRoot ?? PROJECTS_ROOT;
  const base = dir === SESSIONS_DIR ? os.homedir() : path.dirname(dir);
  if (linkBetween(base, dir)) return { state: 'ok', chats: [], helpers: [] };
  const match = o.matchWindow !== false;
  const resolver = o.resolver ?? new WindowResolver({ hostPid: o.hostPid, procs: o.procs });
  let names: string[] = [];
  try { names = fs.readdirSync(dir).filter((f) => /^\d{1,10}\.json$/.test(f)).slice(0, MAX_SESSION_FILES); } catch { /* no folder: no chats */ }
  const sessions: Array<{ pid: number; sessionId: string; cwd: string; printMode: boolean }> = [];
  for (const name of names) {
    const pid = parseInt(name, 10);
    if (pid === o.hostPid) continue;
    const text = readCapped(path.join(dir, name), SESSION_FILE_BYTES, base);
    let j: any;
    try { j = text ? JSON.parse(text) : null; } catch { j = null; }
    if (!j || typeof j !== 'object') continue;
    if (j.pid !== undefined && j.pid !== pid) continue;
    const sessionId = typeof j.sessionId === 'string' && ID_RE.test(j.sessionId) ? j.sessionId : null;
    if (!sessionId) continue;
    // `kind` says "interactive" for helpers too, so it is not used
    sessions.push({ pid, sessionId, cwd: typeof j.cwd === 'string' ? j.cwd.slice(0, 1024) : '', printMode: j.entrypoint === 'sdk-cli' });
  }
  const live = new Set(sessions.filter((s) => !o.procs.alive || o.procs.alive(s.pid)).map((s) => s.pid));
  const chats: WindowChat[] = [];
  const helpers: WindowChat[] = [];
  let unreadable = 0;
  for (const { pid, sessionId, cwd, printMode } of sessions) {
    let helper = printMode;
    if (match) {
      const r = resolver.resolve(pid, sessionId);
      if (r === 'unknown') { unreadable++; continue; }
      if (r !== 'yes') continue; // not mine, gone, or still being fetched
      if (resolver.isHelper(pid, sessionId, live)) helper = true;
    } else {
      if (!live.has(pid)) continue;
      if (!(o.folders || []).some((f) => sameFolder(cwd, f))) continue;
    }
    const tr = findTranscript(projectsRoot, sessionId, cwd);
    (helper ? helpers : chats).push({ pid, sessionId, folder: path.basename(cwd.replace(/[\\/]+$/, '')) || '', transcript: tr ? tr.file : null, mtimeMs: tr ? tr.mtimeMs : 0 });
  }
  chats.sort((a, b) => b.mtimeMs - a.mtimeMs);
  helpers.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return { state: !chats.length && unreadable ? 'unknown' : 'ok', chats, helpers };
}

// ---- which chat is in front ---------------------------------------------------------------------------------------

const TITLE_HEAD_BYTES = 256 * 1024;
const TITLE_TAIL_BYTES = 2 * 1024 * 1024;
const titles = new Map<string, { sig: string; title: string | null }>();

/** The custom title (last one wins), else the automatic title, in the text given. */
function titleIn(raw: string): string | null {
  let custom: string | null = null, auto: string | null = null;
  for (const m of raw.matchAll(/"type":"custom-title","customTitle":"((?:[^"\\]|\\.)*)"/g)) custom = m[1];
  if (!custom) for (const m of raw.matchAll(/"type":"ai-title","aiTitle":"((?:[^"\\]|\\.)*)"/g)) auto = m[1];
  const t = custom || auto;
  try { return t ? JSON.parse('"' + t + '"') : null; } catch { return null; }
}

/** A chat's title, from the first 256 KiB and the last 2 MiB of its transcript (cached by size and time). */
function chatTitle(file: string, projectsRoot: string): string | null {
  const base = projectsRoot === PROJECTS_ROOT ? os.homedir() : path.dirname(projectsRoot);
  const real = resolveContained(file, projectsRoot, base);
  const o = real ? openChecked(real, base) : null;
  if (!real || !o) return null;
  try {
    const sig = `${o.size}|${o.mtimeMs}`;
    const hit = titles.get(real);
    if (hit && hit.sig === sig) return hit.title;
    const read = (from: number, len: number): string => {
      const buf = Buffer.alloc(len);
      return buf.toString('utf8', 0, fs.readSync(o.fd, buf, 0, len, from));
    };
    const tail = Math.min(o.size, TITLE_TAIL_BYTES);
    const head = o.size > tail ? read(0, Math.min(o.size, TITLE_HEAD_BYTES)) + '\n' : '';
    const title = titleIn(head + read(o.size - tail, tail));
    titles.set(real, { sig, title });
    if (titles.size > 40) titles.delete(titles.keys().next().value as string);
    return title;
  } catch {
    return null;
  } finally {
    try { fs.closeSync(o.fd); } catch { /* closed */ }
  }
}

/** A tab label means a title when equal, or, for a shortened label ending in "…", when the title starts with it. */
function labelMeans(label: string, title: string | null): boolean {
  const l = label.trim();
  if (!l || !title) return false;
  const cut = l.endsWith('…') ? l.replace(/…+$/, '').trimEnd() : null;
  return title === l || (!!cut && title.startsWith(cut));
}

/**
 * The label of the chat tab you are in. On a tab that is not a chat (a code file), the chat tab you were in last, while it is
 * still open. Null: no chat tab to go by (for example the chat is in the side bar).
 */
function focusedChatLabel(memory: WindowResolver): string | null {
  let groups: any;
  try { groups = require('vscode').window.tabGroups; } catch { return null; } // outside the editor
  if (!groups) return null;
  const isChat = (t: any): boolean => !!(t && t.input && /claudeVSCodePanel/.test(String(t.input.viewType || '')));
  const active = groups.activeTabGroup && groups.activeTabGroup.activeTab;
  if (isChat(active)) return (memory.focusLabel = String(active.label || ''));
  const open = (groups.all || []).some((g: any) => (g.tabs || []).some((t: any) => isChat(t) && t.label === memory.focusLabel));
  return open ? memory.focusLabel : (memory.focusLabel = null);
}

const SUBAGENT_RECENT_MS = 5 * 60 * 1000;
const SUBAGENT_TAIL_BYTES = 128 * 1024;

/** The newest reply of each subagent of a chat that was written in the last 5 minutes (<chat>/subagents/agent-*.jsonl). */
function recentSubagents(chat: WindowChat, projectsRoot: string): TurnUsage[] {
  if (!chat.transcript) return [];
  const base = projectsRoot === PROJECTS_ROOT ? os.homedir() : path.dirname(projectsRoot);
  const dir = path.join(path.dirname(chat.transcript), chat.sessionId, 'subagents');
  if (linkBetween(base, dir)) return [];
  let names: string[] = [];
  try { names = fs.readdirSync(dir).filter((f) => /^agent-[\w-]+\.jsonl$/.test(f)).slice(0, 200); } catch { return []; }
  const out: TurnUsage[] = [];
  for (const name of names) {
    const real = resolveContained(path.join(dir, name), projectsRoot, base);
    const o = real ? openChecked(real, base) : null;
    if (!o) continue;
    try {
      if (Date.now() - o.mtimeMs > SUBAGENT_RECENT_MS) continue;
      const buf = Buffer.alloc(Math.min(o.size, SUBAGENT_TAIL_BYTES));
      fs.readSync(o.fd, buf, 0, buf.length, o.size - buf.length);
      // every entry in a subagent's own file is marked as a side chain, which the main-thread reader skips
      const turns = parseTurns(buf.toString('utf8').replace(/"isSidechain":true/g, '"isSidechain":false'));
      if (turns.length) out.push(turns[turns.length - 1]);
    } catch {
      /* unreadable: not listed */
    } finally {
      try { fs.closeSync(o.fd); } catch { /* closed */ }
    }
  }
  return out;
}

/** The model chosen in the user's Claude settings (often a short name such as `haiku[1m]`), or null. */
function settingsModel(sessionsDir: string): string | null {
  const home = path.dirname(sessionsDir);
  const text = readCapped(path.join(home, 'settings.json'), 256 * 1024, path.dirname(home));
  try {
    const m = text ? JSON.parse(text).model : null;
    return typeof m === 'string' ? m.slice(0, 120) : null;
  } catch {
    return null;
  }
}

export interface WindowChip {
  text: string;
  /** short form for the status bar */
  bar: string;
  tooltip: string;
  /** amber (warn) under 25% left, red (over) under 10% left */
  level: 'ok' | 'warn' | 'over';
}

export interface ChipOpts extends ScanOpts {
  override: number;
  /** show the share used instead of the share left */
  showUsed: boolean;
}

export function shortModelName(model: string | undefined): string {
  const m = (model || '').toLowerCase().replace(/\[1m\]|[-_]1m\b/g, '').replace(/^claude[-_]/, '');
  const first = m.split(/[-_.]/)[0];
  return /^[a-z]{2,20}$/.test(first) ? first[0].toUpperCase() + first.slice(1) : 'Chat';
}

interface Measure {
  name: string;
  tokens: number;
  size: number;
  /** a size from the setting counts as proven; an inferred size is dropped when the tokens exceed it */
  known: boolean;
  source: string;
}

function measure(chat: WindowChat, o: ChipOpts, chosen: ContextInput | null): Measure | null {
  const turns = readTurns(chat.transcript, o.projectsRoot ?? PROJECTS_ROOT);
  if (!turns.length) return null;
  const last = turns[turns.length - 1];
  const win = windowFor(chosen, o.override, last.model);
  const known = win.size > 0 && (win.source === 'setting' || last.tokens <= win.size);
  return { name: shortModelName(last.model), tokens: last.tokens, size: known ? win.size : 0, known, source: win.source };
}

function line(m: Measure, showUsed: boolean): { text: string; leftPct: number | null } {
  if (!m.known) return { text: `${m.name} ${fmtTokens(m.tokens)} used · window size unknown`, leftPct: null };
  const leftPct = Math.max(0, ((m.size - m.tokens) * 100) / m.size);
  const text = showUsed
    ? `${m.name} ${Math.min(100, Math.round((m.tokens * 100) / m.size))}% used, ${fmtTokens(m.tokens)}`
    : `${m.name} ${Math.round(leftPct)}% left, ${fmtTokens(Math.max(0, m.size - m.tokens))}`;
  return { text, leftPct };
}

/** The chip for this window, or null when no chat of this window has a reply to measure. */
export function windowChip(o: ChipOpts): WindowChip | null {
  const resolver = o.resolver ?? new WindowResolver({ hostPid: o.hostPid, procs: o.procs });
  const scan = scanWindowChats({ ...o, resolver });
  if (scan.state === 'unknown') {
    return {
      text: 'window unknown', bar: 'window unknown', level: 'ok',
      tooltip: 'Context: window unknown. A Claude chat file exists, but this system would not say which VS Code window it belongs to, so no chat is shown rather than a guess.'
    };
  }
  const projectsRoot = o.projectsRoot ?? PROJECTS_ROOT;
  const model = settingsModel(o.sessionsDir ?? SESSIONS_DIR);
  const chosen: ContextInput | null = model ? { transcriptPath: null, modelId: model, windowSize: null, usedPct: null } : null;
  const label = focusedChatLabel(resolver);
  const named = scan.chats.map((chat) => ({ chat, title: chat.transcript ? chatTitle(chat.transcript, projectsRoot) : null }));
  const hits = label === null ? [] : named.filter((x) => labelMeans(label, x.title));
  const focused = hits.length === 1 ? hits[0].chat : null;
  const rows: Array<{ chat: WindowChat; title: string | null; m: Measure }> = [];
  for (const { chat, title } of named) {
    if (!chat.transcript || (rows.length >= 6 && chat !== focused)) continue;
    const m = measure(chat, o, chosen);
    if (m) rows.push({ chat, title, m });
  }
  if (focused && !rows.some((r) => r.chat === focused)) {
    const text = 'no reply yet in this chat';
    return {
      text, bar: text, level: 'ok',
      tooltip: `Following the chat tab: ${named.find((x) => x.chat === focused)?.title ?? ''}\nThe chat tab in front matches this chat, and it has no reply yet, so there is no model or context to show. The first reply will fill it in.`
    };
  }
  if (!rows.length) return null;
  const folderMode = o.matchWindow === false;
  const followed = rows.find((r) => r.chat === focused);
  const main = followed ?? rows[0];
  const shown = line(main.m, o.showUsed);
  const left = line(main.m, false);
  const level: WindowChip['level'] = left.leftPct === null ? 'ok' : left.leftPct < 10 ? 'over' : left.leftPct < 25 ? 'warn' : 'ok';
  const others = rows.filter((r) => r !== main).map((r) => `Other chat in ${folderMode ? 'this folder' : 'this window'}: ${r.title ? r.title.slice(0, 60) + ' · ' : ''}${line(r.m, o.showUsed).text}${r.chat.folder ? ' · folder ' + r.chat.folder : ''}`);
  const helperLines = scan.helpers.slice(0, 6).map((h) => {
    const turns = readTurns(h.transcript, projectsRoot);
    const last = turns[turns.length - 1];
    return last ? `  ${shortModelName(last.model)}, ${last.tokens.toLocaleString('en-US')} tokens` : '  no reply yet';
  });
  const helpers = scan.helpers.length
    ? [`${scan.helpers.length} helper process${scan.helpers.length === 1 ? '' : 'es'} (not shown in the chip):`, ...helperLines]
    : [];
  const agents = recentSubagents(main.chat, projectsRoot);
  const agentLines = agents.length
    ? [`${agents.length} subagent${agents.length === 1 ? '' : 's'} of this chat, written in the last 5 minutes:`, ...agents.slice(0, 6).map((a) => `  ${shortModelName(a.model)}, ${a.tokens.toLocaleString('en-US')} tokens`)]
    : [];
  const how = main.m.source === 'setting' ? 'set by you (claudeStatusStrip.contextWindowOverride)' : main.m.source === 'unknown' ? 'unknown' : 'inferred from the model, so it is an estimate';
  const which = followed
    ? [`Following the chat tab: ${followed.title}`]
    : folderMode ? [] : ['Last active chat: no chat tab in front matches exactly one chat of this window, so the chat written last is shown.'];
  const tooltip = [
    ...(folderMode && !followed ? ['Newest chat in this folder (window matching is off: claudeStatusStrip.contextMatchWindow).'] : []),
    ...which,
    `Context of the Claude chat in ${folderMode ? 'the workspace folder' : 'this VS Code window'}${main.chat.folder ? ' (folder ' + main.chat.folder + ')' : ''}: ${main.m.tokens.toLocaleString('en-US')} tokens in the newest reply.`,
    main.m.known
      ? `Window size: ${main.m.size.toLocaleString('en-US')} tokens, ${how}. Compaction may happen earlier, so the real room left can be smaller.`
      : 'The window size is unknown for this model, so no percent is shown. Set claudeStatusStrip.contextWindowOverride to your real window size.',
    ...others,
    ...helpers,
    ...agentLines,
    'At 25% or less left: write a checkpoint of where you are, then run /compact or start a new chat.'
  ].join('\n');
  const suffix = followed ? '' : folderMode ? ' · newest chat in this folder' : ' · last active chat';
  const text = shown.text + suffix;
  return { text, bar: text, tooltip, level };
}

// ---- process data -------------------------------------------------------------------------------------------------

/** Parent id from the text of /proc/<pid>/stat ("pid (name) state ppid ..."); the name may hold spaces and brackets. */
export function parseProcStat(text: string): number | undefined {
  const i = text.lastIndexOf(')');
  if (i < 0) return undefined;
  const n = Number(text.slice(i + 1).trim().split(/\s+/)[1]);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

/** Parent ids from `ProcessId`/`ParentProcessId` rows as JSON (one row is an object, many are an array). */
export function parseWinTable(json: string): Record<number, number> | null {
  let v: any;
  try { v = JSON.parse(json); } catch { return null; }
  const rows = Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : null;
  if (!rows) return null;
  const out: Record<number, number> = {};
  for (const r of rows) if (r && Number.isInteger(r.ProcessId) && Number.isInteger(r.ParentProcessId)) out[r.ProcessId] = r.ParentProcessId;
  return out;
}

/** Parent ids from `ps -A -o pid=,ppid=` lines. */
export function parsePsTable(text: string): Record<number, number> {
  const out: Record<number, number> = {};
  for (const l of text.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(l);
    if (m) out[Number(m[1])] = Number(m[2]);
  }
  return out;
}

function readProcStat(pid: number): number | null | undefined {
  let fd = -1;
  try {
    fd = fs.openSync(`/proc/${pid}/stat`, 'r');
    const buf = Buffer.alloc(4096);
    const got = fs.readSync(fd, buf, 0, buf.length, 0);
    return parseProcStat(buf.toString('utf8', 0, got));
  } catch (e: any) {
    return e && (e.code === 'ENOENT' || e.code === 'ESRCH') ? null : undefined;
  } finally {
    if (fd >= 0) try { fs.closeSync(fd); } catch { /* closed */ }
  }
}

const SNAPSHOT_MS = 20 * 1000;

type ExecFn = (file: string, args: string[], opts: { timeout: number; maxBuffer: number; windowsHide: boolean }, cb: (err: Error | null, out: string | Buffer) => void) => unknown;

export interface SystemProcsOpts {
  platform?: NodeJS.Platform;
  exec?: ExecFn;
  now?: () => number;
  alive?: (pid: number) => boolean;
}

/**
 * The process table of this machine. Linux reads /proc per process (no launch). Windows and macOS take one bounded snapshot
 * in the background, and only when the resolver asks for it (a new chat was seen), never more often than every 20 s.
 */
export class SystemProcs implements ProcTable {
  private table: Record<number, number> | null = null;
  private startedAt = 0;
  private lastTry = -Infinity;
  private busy = false;
  private readonly mode: 'proc' | 'win' | 'ps' | 'none';
  private readonly exec: ExecFn;
  private readonly now: () => number;
  private readonly isAlive: (pid: number) => boolean;

  constructor(o: SystemProcsOpts = {}) {
    const pf = o.platform ?? process.platform;
    this.mode = pf === 'linux' ? 'proc' : pf === 'win32' ? 'win' : pf === 'darwin' ? 'ps' : 'none';
    this.exec = o.exec ?? (execFile as unknown as ExecFn);
    this.now = o.now ?? Date.now;
    this.isAlive = o.alive ?? ((pid) => {
      try { process.kill(pid, 0); return true; } catch (e: any) { return !!e && e.code === 'EPERM'; }
    });
  }

  alive(pid: number): boolean { return this.isAlive(pid); }

  parent(pid: number): number | null | undefined {
    if (this.mode === 'proc') return readProcStat(pid);
    if (this.mode === 'none' || !this.table) return undefined;
    return Object.prototype.hasOwnProperty.call(this.table, pid) ? this.table[pid] : null;
  }

  tableAt(): number | undefined { return this.mode === 'proc' ? undefined : this.table ? this.startedAt : 0; }

  /** Take a snapshot now. False = not started (one is running, or the last try was under 20 s ago, or this system has none). */
  snapshot(done: (ok: boolean) => void): boolean {
    if ((this.mode !== 'win' && this.mode !== 'ps') || this.busy || this.now() - this.lastTry < SNAPSHOT_MS) return false;
    this.busy = true;
    this.lastTry = this.now();
    const began = this.lastTry;
    const finish = (t: Record<number, number> | null): void => {
      this.busy = false;
      if (t) { this.table = t; this.startedAt = began; }
      done(!!t);
    };
    const opts = { timeout: 8000, maxBuffer: 4 * 1024 * 1024, windowsHide: true };
    try {
      if (this.mode === 'win') {
        const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        const cmd = 'Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId | Select-Object ProcessId,ParentProcessId | ConvertTo-Json -Compress';
        this.exec(exe, ['-NoProfile', '-NonInteractive', '-Command', cmd], opts, (err, out) => finish(err ? null : parseWinTable(String(out))));
      } else {
        this.exec('/bin/ps', ['-A', '-o', 'pid=,ppid='], opts, (err, out) => finish(err ? null : parsePsTable(String(out))));
      }
    } catch {
      finish(null);
    }
    return true;
  }
}
