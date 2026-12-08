import * as fs from 'fs';

/**
 * The "Context" chip: how full the active Claude Code session's context window is.
 *
 * The status-line script records, from Claude Code's documented status-line input
 * (https://code.claude.com/docs/en/statusline): `transcript_path`, `model.id`,
 * `context_window.context_window_size` and `context_window.used_percentage`. This file turns that into
 * numbers. Tokens come from the newest assistant turn in the local transcript:
 * input_tokens + cache_read_input_tokens + cache_creation_input_tokens.
 * Nothing here touches the network.
 */

/** What the status-line script saved about the active session. */
export interface ContextInput {
  transcriptPath: string | null;
  modelId: string | null;
  /** context_window.context_window_size, when the status line reported it */
  windowSize: number | null;
  /** context_window.used_percentage, when the status line reported it (informational; see README) */
  usedPct: number | null;
}

export type WindowSource = 'setting' | 'statusline' | 'model';

export interface WindowSize {
  size: number;
  source: WindowSource;
}

export const DEFAULT_WINDOW = 200000;
export const LARGE_WINDOW = 1000000;
/** Read only this much from the end of the transcript. */
const TAIL_BYTES = 512 * 1024;
/** Turns used for the "recent pace". */
const PACE_TURNS = 8;
export const WARN_PCT = 80;

function posNum(v: unknown): number | null {
  return typeof v === 'number' && isFinite(v) && v > 0 ? v : null;
}

/**
 * Window size. A positive setting wins; then the size the status line reported; then the model id
 * (an id with a `[1m]` or `-1m` marker is a 1,000,000-token window, anything else 200,000).
 */
export function windowFor(input: ContextInput | null, override: number): WindowSize {
  const o = posNum(override);
  if (o !== null) return { size: Math.round(o), source: 'setting' };
  const fromInput = posNum(input?.windowSize);
  if (fromInput !== null) return { size: Math.round(fromInput), source: 'statusline' };
  const id = (input?.modelId || '').toLowerCase();
  return { size: /\[1m\]|[-_]1m\b/.test(id) ? LARGE_WINDOW : DEFAULT_WINDOW, source: 'model' };
}

export interface TurnUsage {
  /** input + cache read + cache creation of one assistant turn */
  tokens: number;
}

/** Tokens of every assistant turn in a transcript text, oldest first. Sub-agent turns and empty turns are skipped. */
export function parseTurns(text: string): TurnUsage[] {
  const out: TurnUsage[] = [];
  for (const line of text.split('\n')) {
    if (!line.includes('"usage"')) continue;
    let o: any;
    try { o = JSON.parse(line); } catch { continue; }
    if (!o || o.type !== 'assistant' || o.isSidechain === true) continue;
    const u = o.message && o.message.usage;
    if (!u || typeof u !== 'object') continue;
    const n = (v: unknown): number => (typeof v === 'number' && isFinite(v) && v > 0 ? v : 0);
    const tokens = n(u.input_tokens) + n(u.cache_read_input_tokens) + n(u.cache_creation_input_tokens);
    if (tokens > 0) out.push({ tokens });
  }
  return out;
}

const cache = new Map<string, { sig: string; turns: TurnUsage[] }>();

/** Turns from the tail of a transcript file (cached by size and mtime). Empty when unreadable. */
export function readTurns(file: string | null): TurnUsage[] {
  if (!file || !/\.jsonl$/i.test(file)) return [];
  try {
    const st = fs.statSync(file);
    const sig = `${st.size}|${st.mtimeMs}`;
    const hit = cache.get(file);
    if (hit && hit.sig === sig) return hit.turns;
    const len = Math.min(st.size, TAIL_BYTES);
    const fd = fs.openSync(file, 'r');
    let text = '';
    try {
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, st.size - len);
      text = buf.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
    if (st.size > len) text = text.slice(text.indexOf('\n') + 1); // drop the cut first line
    const turns = parseTurns(text);
    cache.set(file, { sig, turns });
    if (cache.size > 20) cache.delete(cache.keys().next().value as string);
    return turns;
  } catch {
    return [];
  }
}

/** Average growth in tokens per turn over the recent turns. Falls (compaction) are ignored. Null when there is no growth to measure. */
export function recentPace(turns: TurnUsage[]): number | null {
  const recent = turns.slice(-(PACE_TURNS + 1));
  const deltas: number[] = [];
  for (let i = 1; i < recent.length; i++) {
    const d = recent[i].tokens - recent[i - 1].tokens;
    if (d > 0) deltas.push(d);
  }
  if (!deltas.length) return null;
  return deltas.reduce((a, b) => a + b, 0) / deltas.length;
}

export interface ChipView {
  tokens: number;
  size: number;
  sizeSource: WindowSource;
  /** unclamped percent of the window */
  pct: number;
  /** true above 100: the window size is probably wrong, so no percent is drawn */
  over: boolean;
  /** "about N more messages at the recent pace", or null */
  messagesLeft: number | null;
  level: 'ok' | 'warn' | 'over';
  /** short text for the chip */
  text: string;
  tooltip: string;
}

export function fmtTokens(n: number): string {
  if (n >= 1000000) return (n / 1000000).toFixed(n >= 10000000 ? 0 : 2).replace(/\.?0+$/, '') + 'M';
  if (n >= 1000) return Math.round(n / 1000) + 'K';
  return String(n);
}

const WHAT_TO_DO = 'At 80% or more: write a checkpoint of where you are, then run /compact or start a new chat.';

/** Build the chip, or null when there is no turn to measure. */
export function buildChip(input: ContextInput | null, turns: TurnUsage[], override: number): ChipView | null {
  if (!turns.length) return null;
  const tokens = turns[turns.length - 1].tokens;
  const win = windowFor(input, override);
  const pct = (tokens / win.size) * 100;
  const over = pct > 100;
  const pace = recentPace(turns);
  const messagesLeft = !over && pace ? Math.max(0, Math.floor((win.size - tokens) / pace)) : null;
  const level: ChipView['level'] = over ? 'over' : pct >= WARN_PCT ? 'warn' : 'ok';
  const used = `${fmtTokens(tokens)} / ${fmtTokens(win.size)}`;
  const text = over
    ? `${used} >100%, window size unknown or wrong`
    : `${Math.round(pct)}% · ${used}` + (messagesLeft !== null ? ` · ~${messagesLeft} msgs left` : '');
  const src =
    win.source === 'setting' ? 'the setting claudeStatusStrip.contextWindowOverride'
      : win.source === 'statusline' ? 'the status-line data (context_window.context_window_size)'
        : `the model id (${input?.modelId || 'unknown'})`;
  const lines = [
    `Context: ${tokens.toLocaleString('en-US')} tokens in the newest reply of the active session, against a ${win.size.toLocaleString('en-US')}-token window (window size from ${src}).`,
    over ? '>100%: the window size is unknown or wrong. Set claudeStatusStrip.contextWindowOverride to your real window size.' : `${Math.round(pct)}% used.`,
    messagesLeft !== null ? `About ${messagesLeft} more messages at the recent pace (${Math.round(pace as number).toLocaleString('en-US')} tokens per message).` : 'Not enough growth yet to estimate the messages left.',
    WHAT_TO_DO
  ];
  return { tokens, size: win.size, sizeSource: win.source, pct, over, messagesLeft, level, text, tooltip: lines.join('\n') };
}
