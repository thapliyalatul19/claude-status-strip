import * as os from 'os';
import { resetClock } from './resetClock';
import * as path from 'path';
import { ContextInput } from './context';
import { readCapped } from './safeio';

/**
 * Usage data the strip shows. The default source is the file written by bin/status-strip-statusline.js
 * from Claude Code's documented status-line input. Reading it is synchronous and never throws; a missing
 * or corrupt file is "no reading yet". Nothing in this file touches the network.
 */

export const USAGE_DIR = path.join(os.homedir(), '.claude-status-strip');
export const USAGE_FILE = path.join(USAGE_DIR, 'usage.json');
/** The file another tool may write (docs/API.md). */
export const FEED_FILE = path.join(USAGE_DIR, 'external-usage.json');

export type Source = 'statusline' | 'external';

/** How the hover names each source. */
export const SOURCE_NAME: Record<Source, string> = { statusline: 'Claude Code status line', external: 'usage feed file' };

/** The feed file's path: the setting when it is set (a leading ~ is the home folder), else the default. */
export function feedPath(setting: unknown): string {
  if (typeof setting !== 'string' || !setting.trim()) return FEED_FILE;
  const s = setting.trim();
  return s === '~' || /^~[\/]/.test(s) ? path.join(os.homedir(), s.slice(1)) : s;
}

export interface Reading {
  fiveHourPct: number | null;
  fiveHourResetsAt: string | null;
  weeklyPct: number | null;
  weeklyResetsAt: string | null;
  /** the active session's context data from the status line, or null */
  context: ContextInput | null;
  source: Source;
  /** ISO time the reading was written */
  writtenAt: string;
}

/** `ok`: a number to show. `waiting`: the window has reset since the reading, so the number is no longer true. `absent`: the source did not report this window. */
export type WindowState = 'ok' | 'waiting' | 'absent';

export interface WindowView {
  pct: number | null;
  resetsAt: string | null;
  state: WindowState;
}

export interface Settled {
  fiveHour: WindowView;
  weekly: WindowView;
  context: ContextInput | null;
  source: Source | null;
  writtenAt: string;
  /** older than the stale limit (or written in the future) */
  stale: boolean;
  /** no file at all */
  missing: boolean;
}

export function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && isFinite(v) ? v : null;
}

/** A reset time as an ISO string. Accepts an ISO string or Unix seconds; anything else is null. */
export function isoOrNull(v: unknown): string | null {
  if (typeof v === 'string') return isNaN(Date.parse(v)) ? null : v;
  const secs = numOrNull(v);
  return secs === null ? null : new Date(secs * 1000).toISOString();
}

/** Size limits for the files the strip reads. */
export const MAX_USAGE_FILE_BYTES = 64 * 1024;
const MAX_TEXT = 80;
const MAX_PATH = 1024;

export function parseContext(raw: any): ContextInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const str = (v: unknown, max = MAX_TEXT): string | null => (typeof v === 'string' && v ? v.slice(0, max) : null);
  const pos = (v: unknown): number | null => (typeof v === 'number' && isFinite(v) && v > 0 ? v : null);
  const c = {
    transcriptPath: str(raw.transcriptPath, MAX_PATH), modelId: str(raw.modelId), windowSize: pos(raw.windowSize), usedPct: numOrNull(raw.usedPct),
    sessionId: str(raw.sessionId), sessionName: str(raw.sessionName), folder: str(raw.folder),
    totalInputTokens: pos(raw.totalInputTokens), claudeVersion: str(raw.claudeVersion)
  };
  return c.transcriptPath || c.modelId || c.windowSize !== null ? c : null;
}

export function parseReading(raw: any, source: Source = 'statusline'): Reading | null {
  if (!raw || typeof raw !== 'object' || typeof raw.writtenAt !== 'string') return null;
  return {
    fiveHourPct: numOrNull(raw.fiveHourPct),
    fiveHourResetsAt: isoOrNull(raw.fiveHourResetsAt),
    weeklyPct: numOrNull(raw.weeklyPct),
    weeklyResetsAt: isoOrNull(raw.weeklyResetsAt),
    // The feed's context block is ignored: the Context chip reads the chats.
    context: source === 'statusline' ? parseContext(raw.context) : null,
    source,
    writtenAt: raw.writtenAt
  };
}

/** Read the status-line file. Null when it is missing or not a usage record. */
export function readUsageFile(file: string = USAGE_FILE): Reading | null {
  try {
    const text = readCapped(file, MAX_USAGE_FILE_BYTES);
    return text === null ? null : parseReading(JSON.parse(text));
  } catch {
    return null;
  }
}

/** Read the usage feed file another tool wrote. Null when it is missing, too big, corrupt or not a usage record. */
export function readFeedFile(file: string = FEED_FILE): Reading | null {
  try {
    const text = readCapped(file, MAX_USAGE_FILE_BYTES);
    return text === null ? null : parseReading(JSON.parse(text), 'external');
  } catch {
    return null;
  }
}

/** Of two readings, the one written later. A reading whose time cannot be read loses; a tie keeps the status line. */
export function newerReading(statusLine: Reading | null, feed: Reading | null): Reading | null {
  if (!feed) return statusLine;
  if (!statusLine) return feed;
  const t = (r: Reading): number => { const v = Date.parse(r.writtenAt); return isNaN(v) ? -Infinity : v; };
  return t(feed) > t(statusLine) ? feed : statusLine;
}

function view(pct: number | null, resetsAt: string | null, now: number): WindowView {
  if (pct === null) return { pct: null, resetsAt: null, state: 'absent' };
  // A reset time in the past means this window has rolled over since Claude Code last reported it.
  if (resetsAt !== null && Date.parse(resetsAt) <= now) return { pct: null, resetsAt, state: 'waiting' };
  return { pct, resetsAt, state: 'ok' };
}

/**
 * Apply the freshness rules. With no reading both windows are `waiting`. A window whose reset time has
 * passed is `waiting` too; the old percentage is never shown as current.
 */
export function settle(r: Reading | null, staleAfterMinutes: number, now: number): Settled {
  if (!r) {
    const w: WindowView = { pct: null, resetsAt: null, state: 'waiting' };
    return { fiveHour: w, weekly: { ...w }, context: null, source: null, writtenAt: '', stale: true, missing: true };
  }
  const ageMs = now - Date.parse(r.writtenAt);
  const limitMs = Math.max(1, staleAfterMinutes) * 60000;
  return {
    fiveHour: view(r.fiveHourPct, r.fiveHourResetsAt, now),
    weekly: view(r.weeklyPct, r.weeklyResetsAt, now),
    context: r.context,
    source: r.source,
    writtenAt: r.writtenAt,
    stale: !(ageMs >= 0 && ageMs <= limitMs),
    missing: false
  };
}

export function fmtCountdown(iso: string | null, now: number = Date.now()): string {
  if (!iso) return '—';
  const ms = Date.parse(iso) - now;
  if (isNaN(ms)) return '—';
  if (ms <= 0) return 'now';
  const min = Math.floor(ms / 60000);
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function fmtResetClock(iso: string | null, now: number = Date.now(), locale?: string): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  return isNaN(t) ? '' : resetClock(t, now, locale);
}

export function fmtPct(p: number | null): string {
  return p === null ? '–' : `${Math.round(p)}%`;
}

export const WAITING_TEXT = 'waiting for a terminal Claude Code reply';
/** No usage file at all: the next step is setup, not waiting. */
export const SETUP_TEXT = 'set up the status line, then reply in a terminal Claude Code session';
