import * as cp from 'child_process';

/**
 * MCP token cost (0.4.19). Claude Code's own `/context` command, run headless (`claude -p "/context"`), reports how
 * many tokens the MCP part of a chat takes, per tool and per server. It makes no model call (measured 12-18 on Claude
 * Code 2.1.295: 0 turns, cost 0) and takes a few seconds, because Claude Code starts the configured servers to list
 * their tools, exactly as a chat does.
 *
 * Two numbers matter and they are different:
 *  - upfront: what every chat pays at the start (tool names and server instructions when tool search is on, the full
 *    definitions when it is off);
 *  - on use: a server's full tool definitions, which load only when one of its tools is searched for or used.
 */

export interface ServerCost {
  /** Server name as Claude Code writes it in tool names (the mcp__<name>__ part). */
  server: string;
  tools: number;
  /** Tokens of its full tool definitions. */
  definitionTokens: number;
}

export interface McpCost {
  at: number;
  /** Tokens in every chat from MCP: names or definitions loaded up front, plus server instructions. */
  upfrontTokens: number;
  /** Tokens of definitions that load only when used (0 when tool search is off). */
  deferredTokens: number;
  /** True when Claude Code defers MCP definitions (tool search on). */
  deferred: boolean;
  servers: ServerCost[];
}

/** "1.4k" -> 1400, "691" -> 691, "~60" -> 60, "< 20" -> 20, "1.2m" -> 1200000. */
export function tokenNumber(s: string): number | null {
  const m = /([\d.,]+)\s*([km])?/i.exec(String(s).replace(/[<~]/g, ''));
  if (!m) return null;
  const n = parseFloat(m[1].replace(/,/g, ''));
  if (!isFinite(n)) return null;
  const mult = m[2] ? (m[2].toLowerCase() === 'k' ? 1000 : 1000000) : 1;
  return Math.round(n * mult);
}

function cells(line: string): string[] {
  return line.split('|').slice(1, -1).map((c) => c.trim());
}

/** Read the markdown `/context` prints. Null when it has no category table (an older or changed Claude Code). */
export function parseContext(md: string, at: number = Date.now()): McpCost | null {
  const lines = String(md).split(/\r?\n/);
  const cat = new Map<string, number>();
  let inCat = false;
  let inTools = false;
  const per = new Map<string, ServerCost>();
  for (const line of lines) {
    if (/^#{2,4}\s/.test(line)) {
      inCat = /usage by category/i.test(line);
      inTools = /^#{2,4}\s+MCP Tools\s*$/i.test(line);
      continue;
    }
    if (!line.startsWith('|')) continue;
    const c = cells(line);
    if (inCat && c.length >= 2) {
      const n = tokenNumber(c[1]);
      if (n !== null) cat.set(c[0].toLowerCase(), n);
    } else if (inTools && c.length >= 3 && /^mcp__/.test(c[0])) {
      const n = tokenNumber(c[2]);
      const server = c[1];
      if (n === null || !server) continue;
      const s = per.get(server) ?? { server, tools: 0, definitionTokens: 0 };
      s.tools++;
      s.definitionTokens += n;
      per.set(server, s);
    }
  }
  if (!cat.size) return null;
  const loaded = cat.get('mcp tools') ?? 0;
  const instructions = cat.get('mcp server instructions') ?? 0;
  const deferredTokens = cat.get('mcp tools (deferred)') ?? 0;
  return {
    at,
    upfrontTokens: loaded + instructions,
    deferredTokens,
    deferred: deferredTokens > 0,
    servers: [...per.values()].sort((a, b) => b.definitionTokens - a.definitionTokens)
  };
}

/** "14.2k tokens" style. */
export function fmtTokens(n: number): string {
  return n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

export type Runner = (cwd: string, timeoutMs: number) => Promise<string>;

/** Runs `claude -p "/context" --output-format json` and returns its `result` text. */
export const runClaudeContext: Runner = (cwd, timeoutMs) =>
  new Promise((resolve, reject) => {
    // Fixed arguments only. A shell is used on Windows so an npm-installed claude.cmd is found as well as claude.exe.
    const win = process.platform === 'win32';
    cp.execFile(win ? 'claude "/context" -p --output-format json' : 'claude', win ? [] : ['-p', '/context', '--output-format', 'json'],
      { cwd, timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024, shell: win },
      (err, stdout) => {
        if (err) return reject(err);
        try {
          const j = JSON.parse(String(stdout));
          if (j && typeof j.result === 'string') return resolve(j.result);
          reject(new Error('no result in the claude output'));
        } catch (e) {
          reject(e instanceof Error ? e : new Error(String(e)));
        }
      });
  });

/** One measurement, parsed. Never throws: null with a reason when it could not be measured. */
export async function measure(cwd: string, run: Runner = runClaudeContext, timeoutMs = 90000): Promise<{ cost: McpCost | null; reason?: string }> {
  try {
    const md = await run(cwd, timeoutMs);
    const cost = parseContext(md);
    return cost ? { cost } : { cost: null, reason: 'Claude Code printed no context table' };
  } catch (e) {
    return { cost: null, reason: e instanceof Error ? e.message.split('\n')[0] : String(e) };
  }
}
