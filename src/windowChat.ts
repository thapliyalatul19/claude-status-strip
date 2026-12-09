import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { linkBetween, readCapped, resolveContained } from './safeio';
import { PROJECTS_ROOT, fmtTokens, readTurns, windowFor } from './context';

/**
 * The Context chip for the chat in THIS VS Code window.
 *
 * Claude Code writes one small file per running session, ~/.claude/sessions/<process id>.json, with the session id and folder.
 * A chat opened in a VS Code window runs as a child of that window's extension host, so a session belongs to this window
 * when its process chain reaches this extension host's own process id. Only process ids are used for that (no command
 * lines, no names). Nothing here touches the network.
 */

export const SESSIONS_DIR = path.join(os.homedir(), '.claude', 'sessions');

/** Parent process id: a number; null = no such process; undefined = it cannot be read (so nothing may be guessed). */
export interface ProcTable {
  parent(pid: number): number | null | undefined;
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
}

export interface ScanOpts {
  hostPid: number;
  sessionsDir?: string;
  projectsRoot?: string;
  procs: ProcTable;
}

const MAX_SESSION_FILES = 400;
const MAX_PROJECT_DIRS = 300;
const MAX_HOPS = 40;
const SESSION_FILE_BYTES = 16 * 1024;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{7,63}$/;

type Reach = 'yes' | 'no' | 'gone' | 'unknown';

function reaches(procs: ProcTable, pid: number, host: number): Reach {
  const seen = new Set<number>();
  let cur = pid;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const p = procs.parent(cur);
    if (p === undefined) return 'unknown';
    if (p === null) return hop === 0 ? 'gone' : 'no';
    if (p === host) return 'yes';
    if (p <= 1 || seen.has(p)) return 'no';
    seen.add(cur);
    cur = p;
  }
  return 'no';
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

/** The chats of this window, newest transcript first. */
export function scanWindowChats(o: ScanOpts): WindowScan {
  const dir = o.sessionsDir ?? SESSIONS_DIR;
  const projectsRoot = o.projectsRoot ?? PROJECTS_ROOT;
  const base = dir === SESSIONS_DIR ? os.homedir() : path.dirname(dir);
  if (linkBetween(base, dir)) return { state: 'ok', chats: [] };
  let names: string[] = [];
  try { names = fs.readdirSync(dir).filter((f) => /^\d{1,10}\.json$/.test(f)).slice(0, MAX_SESSION_FILES); } catch { /* no folder: no chats */ }
  const chats: WindowChat[] = [];
  let unreadable = 0;
  for (const name of names) {
    const pid = parseInt(name, 10);
    if (pid === o.hostPid) continue;
    const r = reaches(o.procs, pid, o.hostPid);
    if (r === 'unknown') { unreadable++; continue; }
    if (r !== 'yes') continue;
    const text = readCapped(path.join(dir, name), SESSION_FILE_BYTES, base);
    let j: any;
    try { j = text ? JSON.parse(text) : null; } catch { j = null; }
    if (!j || typeof j !== 'object') continue;
    if (j.pid !== undefined && j.pid !== pid) continue;
    const sessionId = typeof j.sessionId === 'string' && ID_RE.test(j.sessionId) ? j.sessionId : null;
    if (!sessionId) continue;
    const cwd = typeof j.cwd === 'string' ? j.cwd.slice(0, 1024) : '';
    const tr = findTranscript(projectsRoot, sessionId, cwd);
    chats.push({ pid, sessionId, folder: path.basename(cwd.replace(/[\\/]+$/, '')) || '', transcript: tr ? tr.file : null, mtimeMs: tr ? tr.mtimeMs : 0 });
  }
  chats.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return { state: !chats.length && unreadable ? 'unknown' : 'ok', chats };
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

function measure(chat: WindowChat, o: ChipOpts): Measure | null {
  const turns = readTurns(chat.transcript, o.projectsRoot ?? PROJECTS_ROOT);
  if (!turns.length) return null;
  const last = turns[turns.length - 1];
  const win = windowFor(null, o.override, last.model);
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
  const scan = scanWindowChats(o);
  if (scan.state === 'unknown') {
    return {
      text: 'window unknown', bar: 'window unknown', level: 'ok',
      tooltip: 'Context: window unknown. A Claude chat file exists, but this system would not say which VS Code window it belongs to, so no chat is shown rather than a guess.'
    };
  }
  const rows: Array<{ chat: WindowChat; m: Measure }> = [];
  for (const chat of scan.chats) {
    if (!chat.transcript) continue;
    const m = measure(chat, o);
    if (m) rows.push({ chat, m });
    if (rows.length >= 6) break;
  }
  if (!rows.length) return null;
  const main = rows[0];
  const shown = line(main.m, o.showUsed);
  const left = line(main.m, false);
  const level: WindowChip['level'] = left.leftPct === null ? 'ok' : left.leftPct < 10 ? 'over' : left.leftPct < 25 ? 'warn' : 'ok';
  const others = rows.slice(1).map((r) => `Other chat in this window: ${line(r.m, o.showUsed).text}${r.chat.folder ? ' · folder ' + r.chat.folder : ''}`);
  const how = main.m.source === 'setting' ? 'set by you (claudeStatusStrip.contextWindowOverride)' : main.m.source === 'unknown' ? 'unknown' : 'inferred from the model, so it is an estimate';
  const tooltip = [
    `Context of the Claude chat in this VS Code window${main.chat.folder ? ' (folder ' + main.chat.folder + ')' : ''}: ${main.m.tokens.toLocaleString('en-US')} tokens in the newest reply.`,
    main.m.known
      ? `Window size: ${main.m.size.toLocaleString('en-US')} tokens, ${how}. Compaction may happen earlier, so the real room left can be smaller.`
      : 'The window size is unknown for this model, so no percent is shown. Set claudeStatusStrip.contextWindowOverride to your real window size.',
    ...others,
    'At 25% or less left: write a checkpoint of where you are, then run /compact or start a new chat.'
  ].join('\n');
  return { text: shown.text, bar: shown.text, tooltip, level };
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

/** The process table of this machine. Linux reads /proc per process; Windows and macOS take a bounded snapshot in the background. */
export class SystemProcs implements ProcTable {
  private table: Record<number, number> | null = null;
  private at = 0;
  private busy = false;
  private readonly mode: 'proc' | 'win' | 'ps' | 'none';

  constructor() {
    this.mode = process.platform === 'linux' ? 'proc' : process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'ps' : 'none';
  }

  parent(pid: number): number | null | undefined {
    if (this.mode === 'proc') return readProcStat(pid);
    if (this.mode === 'none' || !this.table) return undefined;
    return Object.prototype.hasOwnProperty.call(this.table, pid) ? this.table[pid] : null;
  }

  /** Windows and macOS: take a fresh snapshot when the last one is old (at most one runs at a time), then call `done`. */
  refresh(done: () => void): void {
    if ((this.mode !== 'win' && this.mode !== 'ps') || this.busy || Date.now() - this.at < SNAPSHOT_MS) return;
    this.busy = true;
    const finish = (t: Record<number, number> | null): void => {
      this.busy = false;
      this.at = Date.now();
      if (t) { this.table = t; done(); }
    };
    const opts = { timeout: 8000, maxBuffer: 4 * 1024 * 1024, windowsHide: true };
    try {
      if (this.mode === 'win') {
        const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        const cmd = 'Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId | Select-Object ProcessId,ParentProcessId | ConvertTo-Json -Compress';
        execFile(exe, ['-NoProfile', '-NonInteractive', '-Command', cmd], opts, (err, out) => finish(err ? null : parseWinTable(String(out))));
      } else {
        execFile('/bin/ps', ['-A', '-o', 'pid=,ppid='], opts, (err, out) => finish(err ? null : parsePsTable(String(out))));
      }
    } catch {
      finish(null);
    }
  }
}
