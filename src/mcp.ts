import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readCapped } from './safeio';
import { McpCost, fmtTokens } from './mcpCost';

/**
 * The MCP line (0.4.18): "MCP: <configured> configured / <seen> seen".
 *
 *  - configured: server NAMES found in the MCP config files of the clients on this computer, each with where it came
 *    from (client, scope, file). Only names and the place are kept; commands, arguments, env values, headers and URLs
 *    are never read into the result.
 *  - seen: servers whose tools Claude Code called in the last N days, counted from its own chat files
 *    (~/.claude/projects/<project>/<chat>.jsonl). Only Claude Code writes those files, so use in any other client is
 *    unknown and is labelled so.
 *
 * It makes no network request and starts no server. It says nothing about token cost and never calls a server
 * "unused": a server can be needed without being called in the window looked at.
 */

export type McpClient = 'Claude Code' | 'Cursor' | 'Claude Desktop' | 'VS Code' | 'Codex' | 'Windsurf';

export interface McpSource {
  client: McpClient;
  /** user / local / project / workspace */
  scope: string;
  file: string;
}

export interface McpServer {
  name: string;
  /** Where it is configured; empty for a server seen in Claude Code calls but in no config file read here. */
  sources: McpSource[];
  /** Claude Code tool calls to it in the window; 0 when not seen. */
  calls: number;
}

export interface McpSummary {
  configured: number;
  seen: number;
  days: number;
  servers: McpServer[];
  /** Chat files read for the "seen" count, and whether a size or count limit cut the scan short. */
  filesRead: number;
  partial: boolean;
  /** When the scan finished (ms). */
  at: number;
}

const MAX_CONFIG_BYTES = 4 * 1024 * 1024; // ~/.claude.json can be large; past this it is skipped, not half-read
const NAME_RULE = /^[\w .@:/-]{1,80}$/;

function readJson(file: string): any {
  try {
    const t = readCapped(file, MAX_CONFIG_BYTES);
    return t === null ? null : JSON.parse(t);
  } catch {
    return null;
  }
}

/** JSON with comments (VS Code's mcp.json): line and block comments and trailing commas removed, strings kept. */
export function parseJsonc(text: string): any {
  let out = '';
  let i = 0;
  let inStr = false;
  while (i < text.length) {
    const c = text[i];
    if (inStr) {
      out += c;
      if (c === '\\') { out += text[i + 1] ?? ''; i += 2; continue; }
      if (c === '"') inStr = false;
      i++;
      continue;
    }
    if (c === '"') { inStr = true; out += c; i++; continue; }
    if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '/' && text[i + 1] === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; i += 2; continue; }
    out += c;
    i++;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

function readJsonc(file: string): any {
  try {
    const t = readCapped(file, MAX_CONFIG_BYTES);
    return t === null ? null : parseJsonc(t);
  } catch {
    return null;
  }
}

function namesOf(map: unknown): string[] {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return [];
  return Object.keys(map as object).filter((k) => NAME_RULE.test(k));
}

function samePath(a: string, b: string): boolean {
  const n = (p: string) => path.resolve(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
}

/** OpenAI's CLI agent keeps servers as [mcp_servers.<name>] tables in ~/.codex/config.toml. Only the table names are read. */
export function codexNames(toml: string): string[] {
  const out = new Set<string>();
  const re = /^\s*\[\s*mcp_servers\.(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_-]+))\s*\]/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(toml))) {
    const n = m[1] ?? m[2] ?? m[3];
    if (n && NAME_RULE.test(n)) out.add(n);
  }
  return [...out];
}

export interface ConfigInputs {
  home: string;
  /** The window's workspace folders (project and local scopes). */
  folders: string[];
  /** %APPDATA% on Windows; null elsewhere. */
  appData: string | null;
}

/** Every configured server name with where it came from. Missing or unreadable files add nothing. */
export function configuredServers(o: ConfigInputs): Map<string, McpSource[]> {
  const found = new Map<string, McpSource[]>();
  const add = (names: string[], src: McpSource) => {
    for (const n of names) {
      const list = found.get(n) ?? [];
      if (!list.some((s) => s.client === src.client && s.scope === src.scope && s.file === src.file)) list.push(src);
      found.set(n, list);
    }
  };
  // Claude Code: user and local scope in ~/.claude.json, project scope in <folder>/.mcp.json.
  const claudeJson = path.join(o.home, '.claude.json');
  const cj = readJson(claudeJson);
  if (cj) {
    add(namesOf(cj.mcpServers), { client: 'Claude Code', scope: 'user', file: claudeJson });
    const projects = cj.projects && typeof cj.projects === 'object' ? cj.projects : {};
    for (const [k, v] of Object.entries(projects)) {
      if (!o.folders.some((f) => samePath(f, k))) continue;
      add(namesOf((v as any)?.mcpServers), { client: 'Claude Code', scope: 'local', file: claudeJson });
    }
  }
  for (const f of o.folders) {
    const p = path.join(f, '.mcp.json');
    add(namesOf(readJson(p)?.mcpServers), { client: 'Claude Code', scope: 'project', file: p });
  }
  // Cursor: user and project.
  const cursorUser = path.join(o.home, '.cursor', 'mcp.json');
  add(namesOf(readJson(cursorUser)?.mcpServers), { client: 'Cursor', scope: 'user', file: cursorUser });
  for (const f of o.folders) {
    const p = path.join(f, '.cursor', 'mcp.json');
    add(namesOf(readJson(p)?.mcpServers), { client: 'Cursor', scope: 'project', file: p });
  }
  // Claude Desktop.
  const desktop = [
    path.join(o.home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'),
    path.join(o.home, '.config', 'Claude', 'claude_desktop_config.json')
  ];
  if (o.appData) desktop.push(path.join(o.appData, 'Claude', 'claude_desktop_config.json'));
  for (const p of desktop) add(namesOf(readJson(p)?.mcpServers), { client: 'Claude Desktop', scope: 'user', file: p });
  // VS Code: workspace .vscode/mcp.json ("servers").
  for (const f of o.folders) {
    const p = path.join(f, '.vscode', 'mcp.json');
    add(namesOf(readJsonc(p)?.servers), { client: 'VS Code', scope: 'workspace', file: p });
  }
  // Windsurf.
  const windsurf = path.join(o.home, '.codeium', 'windsurf', 'mcp_config.json');
  add(namesOf(readJson(windsurf)?.mcpServers), { client: 'Windsurf', scope: 'user', file: windsurf });
  // OpenAI's CLI agent.
  const cliToml = path.join(o.home, '.codex', 'config.toml');
  try {
    const t = readCapped(cliToml, MAX_CONFIG_BYTES);
    if (t !== null) add(codexNames(t), { client: 'Codex', scope: 'user', file: cliToml });
  } catch {
    /* unreadable: nothing added */
  }
  return found;
}

/** Claude Code names a server's tools mcp__<name>__<tool>, with characters outside [A-Za-z0-9_-] turned into _. */
export function toolPrefixName(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, '_');
}

const CALL_RE = /"type"\s*:\s*"tool_use"[^{}]{0,400}?"name"\s*:\s*"mcp__([A-Za-z0-9_-]+?)__[A-Za-z0-9_.-]+"/g;

/** Tool calls per server in one piece of chat-file text. Only tool_use names are matched; message text is never kept. */
export function countCalls(text: string, into: Map<string, number> = new Map()): Map<string, number> {
  CALL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CALL_RE.exec(text))) into.set(m[1], (into.get(m[1]) ?? 0) + 1);
  return into;
}

/** Calls per server per UTC day (YYYY-MM-DD; '?' when the line had no time). */
export type DayCounts = Map<string, Map<string, number>>;

const TS_RE = /"timestamp"\s*:\s*"(\d{4}-\d{2}-\d{2})/;

/**
 * Tool calls per server per day, from chat-file text (0.4.24). Each call is dated by its own line's timestamp, so a
 * window of N days counts only calls made in those days, not every call in a file that was touched recently.
 */
export function countCallsByDay(text: string, into: DayCounts = new Map()): DayCounts {
  for (const line of text.split('\n')) {
    if (line.indexOf('mcp__') < 0 || line.indexOf('tool_use') < 0) continue;
    const day = TS_RE.exec(line)?.[1] ?? '?';
    CALL_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = CALL_RE.exec(line))) {
      const d = into.get(m[1]) ?? new Map<string, number>();
      d.set(day, (d.get(day) ?? 0) + 1);
      into.set(m[1], d);
    }
  }
  return into;
}

function copyDays(src: DayCounts): DayCounts {
  const out: DayCounts = new Map();
  for (const [k, v] of src) out.set(k, new Map(v));
  return out;
}

interface FileMemo { size: number; mtimeMs: number; calls: DayCounts }

export interface ScanLimits {
  days: number;
  /** Bytes read in one pass, newest files first; the rest waits for the next pass. */
  maxBytes: number;
  /** Files read in one pass. */
  maxFiles: number;
}

export const DEFAULT_LIMITS: ScanLimits = { days: 14, maxBytes: 256 * 1024 * 1024, maxFiles: 4000 };

const CHUNK = 1024 * 1024;

/**
 * Counts Claude Code's MCP tool calls from its chat files. Chat files only grow, so a file read before is read again
 * only from where it ended. Runs on demand, off the repaint path, and yields between chunks.
 */
export class CallScanner {
  private memo = new Map<string, FileMemo>();
  constructor(private readonly projectsDir: string = path.join(os.homedir(), '.claude', 'projects')) {}

  async scan(limits: ScanLimits = DEFAULT_LIMITS, now: number = Date.now()): Promise<{ calls: Map<string, number>; filesRead: number; partial: boolean }> {
    const since = now - limits.days * 86400000;
    const sinceDay = new Date(since).toISOString().slice(0, 10);
    const files: { file: string; size: number; mtimeMs: number }[] = [];
    let dirs: string[] = [];
    try {
      dirs = (await fs.promises.readdir(this.projectsDir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => path.join(this.projectsDir, d.name));
    } catch {
      return { calls: new Map(), filesRead: 0, partial: false };
    }
    for (const d of dirs) {
      let names: string[] = [];
      try {
        names = (await fs.promises.readdir(d)).filter((n) => n.endsWith('.jsonl'));
      } catch {
        continue;
      }
      for (const n of names) {
        const file = path.join(d, n);
        try {
          const st = await fs.promises.stat(file);
          if (st.isFile() && st.mtimeMs >= since) files.push({ file, size: st.size, mtimeMs: st.mtimeMs });
        } catch {
          /* gone */
        }
      }
    }
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const keep = new Set(files.map((f) => f.file));
    for (const k of [...this.memo.keys()]) if (!keep.has(k)) this.memo.delete(k);
    let bytes = 0;
    let read = 0;
    let partial = false;
    for (const f of files) {
      const old = this.memo.get(f.file);
      if (old && old.size === f.size && old.mtimeMs === f.mtimeMs) continue;
      const from = old && f.size > old.size ? old.size : 0;
      if (read >= limits.maxFiles || bytes + (f.size - from) > limits.maxBytes) { partial = true; continue; }
      const calls = from > 0 && old ? copyDays(old.calls) : new Map() as DayCounts;
      const got = await this.readFrom(f.file, from, f.size, calls);
      if (got === null) continue;
      bytes += got;
      read++;
      this.memo.set(f.file, { size: f.size, mtimeMs: f.mtimeMs, calls });
    }
    const total = new Map<string, number>();
    for (const f of files) {
      const m = this.memo.get(f.file);
      if (!m) continue;
      for (const [k, days] of m.calls) {
        let n = 0;
        // A call with no time is counted when its file is inside the window (it was selected by its date).
        for (const [day, c] of days) if (day === '?' || day >= sinceDay) n += c;
        if (n) total.set(k, (total.get(k) ?? 0) + n);
      }
    }
    return { calls: total, filesRead: read, partial };
  }

  /** Read [from, to) in chunks; a line cut at a chunk end is carried into the next chunk. Returns bytes read or null. */
  private async readFrom(file: string, from: number, to: number, calls: DayCounts): Promise<number | null> {
    let fh: fs.promises.FileHandle | undefined;
    try {
      fh = await fs.promises.open(file, 'r');
      let pos = from;
      let carry = '';
      const buf = Buffer.alloc(CHUNK);
      while (pos < to) {
        const { bytesRead } = await fh.read(buf, 0, Math.min(CHUNK, to - pos), pos);
        if (bytesRead <= 0) break;
        pos += bytesRead;
        const text = carry + buf.toString('utf8', 0, bytesRead);
        const cut = text.lastIndexOf('\n');
        if (cut < 0) { carry = text.length > 4 * CHUNK ? '' : text; continue; }
        countCallsByDay(text.slice(0, cut), calls);
        carry = text.slice(cut + 1);
        await new Promise((r) => setImmediate(r));
      }
      if (carry) countCallsByDay(carry, calls);
      return pos - from;
    } catch {
      return null;
    } finally {
      await fh?.close().catch(() => undefined);
    }
  }
}

/** Join the two halves. A configured server matches calls by its tool-prefix form of the name. */
export function summarize(configured: Map<string, McpSource[]>, calls: Map<string, number>, days: number, filesRead: number, partial: boolean, at: number): McpSummary {
  const servers: McpServer[] = [];
  const matched = new Set<string>();
  for (const [name, sources] of configured) {
    const key = toolPrefixName(name);
    const n = calls.get(key) ?? 0;
    if (n > 0) matched.add(key);
    servers.push({ name, sources, calls: n });
  }
  for (const [key, n] of calls) if (!matched.has(key)) servers.push({ name: key, sources: [], calls: n });
  servers.sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name));
  return {
    configured: configured.size,
    seen: servers.filter((s) => s.calls > 0).length,
    days,
    servers,
    filesRead,
    partial,
    at
  };
}

export function mcpLine(s: McpSummary): string {
  return `MCP: ${s.configured} configured / ${s.seen} seen`;
}

function clientsOf(s: McpServer): string {
  const by = new Map<string, string[]>();
  for (const src of s.sources) by.set(src.client, [...(by.get(src.client) ?? []), src.scope]);
  return [...by].map(([c, scopes]) => `${c} (${[...new Set(scopes)].join(', ')})`).join(', ');
}

/** One row per server for the menu list: name, where it is configured, what is known about its use. */
export function serverRows(s: McpSummary, cost: McpCost | null = null): { label: string; description: string; detail: string }[] {
  const costOf = new Map((cost?.servers ?? []).map((c) => [c.server, c]));
  return s.servers.map((v) => {
    const others = [...new Set(v.sources.map((x) => x.client).filter((c) => c !== 'Claude Code'))];
    const inClaude = v.sources.some((x) => x.client === 'Claude Code');
    const use = v.calls > 0 ? `${v.calls} Claude Code call${v.calls === 1 ? '' : 's'} in ${s.days} days` : inClaude ? `no observed Claude Code calls in ${s.days} days` : '';
    const other = others.length ? `use in ${others.join(', ')}: unknown` : '';
    const c = costOf.get(toolPrefixName(v.name)) ?? costOf.get(v.name);
    const tok = c ? `${c.tools} tool${c.tools === 1 ? '' : 's'}, ${fmtTokens(c.definitionTokens)} tokens of definitions ${cost && cost.deferred ? '(load only when one is used)' : '(can consume context at startup)'}` : '';
    return {
      label: v.name,
      description: v.sources.length ? clientsOf(v) : 'in no config file read here: built into the app, a claude.ai connector or a plugin',
      detail: [use, tok, other].filter((x) => x).join(' · ')
    };
  });
}

/** Markdown for the status bar hover. */
/** One line on what MCP costs a chat, from the last /context measurement. */
export function costLine(cost: McpCost, now: number = Date.now()): string {
  const h = Math.max(0, Math.round((now - cost.at) / 3600000));
  const age = h < 1 ? 'measured within the hour' : h < 48 ? `measured ${h} h ago` : `measured ${Math.round(h / 24)} days ago`;
  return cost.deferred
    ? `MCP can consume ${fmtTokens(cost.upfrontTokens)} tokens at startup (tool names and server instructions); ${fmtTokens(cost.deferredTokens)} more of tool definitions load only when a tool is used (${age}).`
    : `MCP can consume ${fmtTokens(cost.upfrontTokens)} tokens at startup: tool search is off, so every tool definition loads up front (${age}).`;
}

export function mcpHover(s: McpSummary, cost: McpCost | null = null): string {
  const notes = [
    `**${mcpLine(s)}** (calls counted over the last ${s.days} days of Claude Code chats${s.partial ? ', partly: the rest is read on the next pass' : ''})`,
    '',
    ...(() => { const n = s.servers.filter((v) => v.calls > 0 && !v.sources.length).length; return n ? [`${n} of the seen servers are in no config file: built into the app, claude.ai connectors or plugins.`, ''] : []; })(),
    ...(cost ? [costLine(cost), ''] : []),
    'Configured = names in the MCP config files of Claude Code, Cursor, Claude Desktop, VS Code, Windsurf and the OpenAI CLI agent. Seen = servers Claude Code called. Use in other clients is unknown. Not seen does not mean unused or safe to remove. Open the Menu for the list.'
  ];
  return notes.join('\n');
}
