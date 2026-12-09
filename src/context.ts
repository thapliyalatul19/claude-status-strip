import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { openChecked, resolveContained } from './safeio';

/** The only folder transcripts are read from. */
export const PROJECTS_ROOT = path.join(os.homedir(), '.claude', 'projects');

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
  /** which session: id, title and the NAME of its folder, when the status line reported them */
  sessionId?: string | null;
  sessionName?: string | null;
  folder?: string | null;
  /** context_window.total_input_tokens: Claude Code's own count of tokens in the window */
  totalInputTokens?: number | null;
  /** Claude Code version; used_percentage means "of the compaction window" from 2.1.336 */
  claudeVersion?: string | null;
}

/** setting: set by you. statusline: reported by Claude Code. model: inferred from the model id. unknown: nothing to infer from. */
export type WindowSource = 'setting' | 'statusline' | 'model' | 'unknown';

export interface WindowSize {
  /** 0 when the source is 'unknown': nothing proves a size, so none is guessed */
  size: number;
  source: WindowSource;
}

export const LARGE_WINDOW = 1000000;
/** Model ids with a known 1,000,000-token window, with or without a date suffix. Any other id needs a [1m] marker. */
const LARGE_WINDOW_MODELS = /^claude-(?:f[a]ble-5(?:-[12])?|op[u]s-5-5|s[o]nnet-5-5|haiku-5-5)(?:-\d{8})?$/;
/** Read only this much from the end of the transcript. */
const TAIL_BYTES = 512 * 1024;
/** Turns used for the "recent pace". */
const PACE_TURNS = 8;
export const WARN_PCT = 80;

function posNum(v: unknown): number | null {
  return typeof v === 'number' && isFinite(v) && v > 0 ? v : null;
}

function base(id: string): string {
  return id.toLowerCase().replace(/\[1m\]|[-_]1m\b/g, '').trim();
}

function largeById(id: string): boolean {
  return /\[1m\]|[-_]1m\b/.test(id.toLowerCase()) || LARGE_WINDOW_MODELS.test(base(id));
}

/**
 * Window size, never guessed. In order: a positive setting; the size the status line reported; the session's own
 * model record (the newest assistant turn of the transcript, which follows a /model choice made in one window;
 * the status line's model id counts when it names the same model or the transcript has none); a per-model table
 * (a `[1m]` or `-1m` marker, or an id in the built-in list, is 1,000,000 tokens). Otherwise the size is unknown (0).
 */
export function windowFor(input: ContextInput | null, override: number, turnModel?: string | null): WindowSize {
  const o = posNum(override);
  if (o !== null) return { size: Math.round(o), source: 'setting' };
  const fromInput = posNum(input?.windowSize);
  if (fromInput !== null) return { size: Math.round(fromInput), source: 'statusline' };
  const ran = (turnModel || '').trim();
  const said = (input?.modelId || '').trim();
  if (ran && largeById(ran)) return { size: LARGE_WINDOW, source: 'model' };
  // The status line's id counts for the model that ran only when it names that model (an alias such as `opus` matches `claude-opus-5-5`).
  const same = !ran || (!!base(said) && (base(ran).includes(base(said)) || base(said).includes(base(ran))));
  if (said && same && largeById(said)) return { size: LARGE_WINDOW, source: 'model' };
  return { size: 0, source: 'unknown' };
}

/** True when Claude Code's version is at least 2.1.336, where used_percentage became "of the auto-compact window". */
export function reportsCompactionPct(version: string | null | undefined): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version || '');
  if (!m) return false;
  const v = [Number(m[1]), Number(m[2]), Number(m[3])], need = [2, 1, 336];
  for (let i = 0; i < 3; i++) if (v[i] !== need[i]) return v[i] > need[i];
  return true;
}

/** "Session: <title or short id> · folder <name>" for the hover; a plain line when the data has neither. */
export function sessionLine(input: ContextInput | null): string {
  const fromPath = input?.transcriptPath ? path.basename(input.transcriptPath).replace(/\.jsonl$/i, '') : '';
  const id = input?.sessionId || fromPath;
  const who = input?.sessionName || (id ? 'id ' + id.slice(0, 8) : '');
  if (!who && !input?.folder) return 'Session: not reported by this version of Claude Code.';
  return 'Session: ' + [who, input?.folder ? 'folder ' + input.folder : ''].filter(Boolean).join(' · ') + '.';
}

export interface TurnUsage {
  /** input + cache read + cache creation of one assistant turn */
  tokens: number;
  /** the model that answered this turn, from the transcript record (absent when the record has none) */
  model?: string;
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
    const model = typeof o.message.model === 'string' && o.message.model && !o.message.model.startsWith('<') ? o.message.model.slice(0, 120) : undefined;
    if (tokens > 0) out.push(model ? { tokens, model } : { tokens });
  }
  return out;
}

const cache = new Map<string, { sig: string; turns: TurnUsage[] }>();

/** Turns from the tail of a transcript file (cached by size and mtime). Empty when unreadable. */
export function readTurns(file: string | null, root: string = PROJECTS_ROOT): TurnUsage[] {
  // The path came from a file anyone could have edited: it must be a .jsonl regular file inside Claude Code's projects folder,
  // with no link or junction anywhere between the home folder and the file (a relocated projects folder is not supported).
  const base = root === PROJECTS_ROOT ? os.homedir() : path.dirname(root);
  const real = file ? resolveContained(file, root, base) : null;
  if (!real) return [];
  // Open first, then judge the opened handle: size and time come from it, and the link check runs after the open.
  const o = openChecked(real, base);
  if (!o) return [];
  try {
    const sig = `${o.size}|${o.mtimeMs}`;
    const hit = cache.get(real);
    if (hit && hit.sig === sig) return hit.turns;
    const len = Math.min(o.size, TAIL_BYTES);
    const buf = Buffer.alloc(len);
    fs.readSync(o.fd, buf, 0, len, o.size - len);
    let text = buf.toString('utf8');
    if (o.size > len) text = text.slice(text.indexOf('\n') + 1); // drop the cut first line
    const turns = parseTurns(text);
    cache.set(real, { sig, turns });
    if (cache.size > 20) cache.delete(cache.keys().next().value as string);
    return turns;
  } catch {
    return [];
  } finally {
    try { fs.closeSync(o.fd); } catch { /* closed */ }
  }
}

/** Average growth in tokens per turn over the recent turns. Falls (compaction) are ignored. Null when there is no growth to measure. */
export function recentPace(turns: TurnUsage[]): number | null {
  return paceReadings(turns).pace;
}

/** Fewest growth readings before a message count is shown. */
export const MIN_GROWTH_READINGS = 3;

/** The recent growth per message and how many growth readings it rests on. */
export function paceReadings(turns: TurnUsage[]): { pace: number | null; n: number } {
  const recent = turns.slice(-(PACE_TURNS + 1));
  const deltas: number[] = [];
  for (let i = 1; i < recent.length; i++) {
    const d = recent[i].tokens - recent[i - 1].tokens;
    if (d > 0) deltas.push(d);
  }
  if (!deltas.length) return { pace: null, n: 0 };
  return { pace: deltas.reduce((a, b) => a + b, 0) / deltas.length, n: deltas.length };
}

export interface ChipView {
  tokens: number;
  size: number;
  sizeSource: WindowSource;
  /** reported: Claude Code's own percent (against the compaction threshold). estimate: tokens against the full window. */
  basis: 'reported' | 'estimate';
  /** the percent shown: Claude Code's reported one, or the full-window estimate, unclamped */
  pct: number;
  /** true above 100 in the estimate: the window size is probably wrong, so no percent is drawn */
  over: boolean;
  /** true when no window size is proven (or the tokens exceed the inferred one): tokens only, no percent */
  sizeUnknown: boolean;
  /** "about N more messages of headroom at the recent pace", or null (hidden when the size is inferred or the readings are few) */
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

function windowSourceText(source: WindowSource, input: ContextInput | null, model?: string): string {
  switch (source) {
    case 'setting': return 'set by you (claudeStatusStrip.contextWindowOverride)';
    case 'statusline': return 'reported by Claude Code (context_window.context_window_size)';
    case 'model': return `inferred from the model (${model || input?.modelId || 'unknown'}), so it is an estimate`;
    default: return 'unknown (no size reported, and nothing proves one for this model), so no percent is shown';
  }
}

/** Build the chip, or null when there is no turn to measure. */
export function buildChip(input: ContextInput | null, turns: TurnUsage[], override: number): ChipView | null {
  if (!turns.length) return null;
  const turnModel = turns.length ? turns[turns.length - 1].model : undefined;
  const win = windowFor(input, override, turnModel);
  const sure = win.source === 'setting' || win.source === 'statusline';
  // Claude Code's own percent is used when it is there and means "of the compaction threshold" (2.1.336 and later).
  const reported = input?.usedPct != null && reportsCompactionPct(input.claudeVersion) && win.source !== 'setting';
  const tokens = reported && input?.totalInputTokens ? input.totalInputTokens : turns[turns.length - 1].tokens;
  // No proven window size, or more tokens than the inferred one holds: say the tokens and that the size is unknown. Never a guessed percent.
  if (!reported && (win.source === 'unknown' || (!sure && (tokens / win.size) * 100 > 100))) {
    const t = tokens.toLocaleString('en-US');
    return {
      tokens, size: win.size, sizeSource: win.source, basis: 'estimate', pct: 0, over: false, sizeUnknown: true, messagesLeft: null, level: 'ok',
      text: `${fmtTokens(tokens)} · window size unknown`,
      tooltip: [
        `Context: ${t} tokens in the newest reply of the active session.`,
        win.size <= 0
          ? 'The window size is unknown: Claude Code did not report one and nothing proves one for this model, so no percent is shown. Set claudeStatusStrip.contextWindowOverride to your real window size.'
          : `The window size is unknown: ${t} tokens is more than the ${win.size.toLocaleString('en-US')} tokens inferred for this model, so no percent is shown. Set claudeStatusStrip.contextWindowOverride to your real window size.`,
        sessionLine(input),
        WHAT_TO_DO
      ].join('\n')
    };
  }
  const { pace, n } = paceReadings(turns);
  const enough = pace !== null && n >= MIN_GROWTH_READINGS;
  let pct: number;
  let over = false;
  let usableSize: number | null = null; // the window the headroom is counted against
  if (reported) {
    pct = input!.usedPct as number;
    usableSize = pct >= 1 ? (tokens * 100) / pct : null;
  } else {
    pct = (tokens / win.size) * 100;
    over = pct > 100;
    usableSize = sure && !over ? win.size : null; // an inferred window gives no headroom count
  }
  const messagesLeft = enough && usableSize ? Math.max(0, Math.floor((usableSize - tokens) / (pace as number))) : null;
  const level: ChipView['level'] = over ? 'over' : pct >= WARN_PCT ? 'warn' : 'ok';
  const sizeTxt = (sure ? '' : '~') + fmtTokens(win.size);
  const head = messagesLeft !== null ? ` · ~${messagesLeft} msgs headroom` : '';
  const text = reported
    ? `${Math.round(pct)}% of usable window · ${fmtTokens(tokens)}${head}`
    : over
      ? `${fmtTokens(tokens)} / ${sizeTxt} >100%, window size unknown or wrong`
      : `~${Math.round(pct)}% of full window · ${fmtTokens(tokens)} / ${sizeTxt}${head}`;
  const lines = [
    `Context: ${tokens.toLocaleString('en-US')} tokens in the newest reply of the active session.`,
    reported
      ? `${Math.round(pct)}% is Claude Code's own figure: tokens against the usable window, which is the compaction threshold when auto-compact is on.`
      : over
        ? '>100%: the window size is unknown or wrong. Set claudeStatusStrip.contextWindowOverride to your real window size.'
        : `~${Math.round(pct)}% is a full-window estimate: tokens against a ${win.size.toLocaleString('en-US')}-token window. Compaction may happen earlier than this, so the real room left can be smaller.`,
    `Full window size${reported ? ' (not used for the percent above)' : ''}: ${win.size.toLocaleString('en-US')} tokens, ${windowSourceText(win.source, input, turnModel)}.`,
    sessionLine(input),
    messagesLeft !== null
      ? `Headroom: about ${messagesLeft} more messages at recent growth (${Math.round(pace as number).toLocaleString('en-US')} tokens per message). An estimate only: message sizes vary, and it is not a countdown to compaction.`
      : !sure && !reported
        ? 'Headroom (messages) is hidden: the window size is only inferred.'
        : 'Headroom (messages) is hidden until there are at least ' + MIN_GROWTH_READINGS + ' growth readings.',
    WHAT_TO_DO
  ];
  return { tokens, size: win.size, sizeSource: win.source, basis: reported ? 'reported' : 'estimate', pct, over, sizeUnknown: false, messagesLeft, level, text, tooltip: lines.join('\n') };
}
