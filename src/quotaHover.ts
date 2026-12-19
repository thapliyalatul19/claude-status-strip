/**
 * Hover cards and warn / exhausted states for the 5h number. The rate is measured over the last 3 hours
 * of readings the extension has seen, saved in its own VS Code state so a window reload keeps them.
 * Readings from before the current 5-hour window are not used; a drop in the percentage also restarts the series. Pure helpers, unit-tested in tests/quotaHover.test.js.
 */

import { resetClock } from './resetClock';

export interface Point { t: number; pct: number }

export const RATE_WINDOW_MIN = 180;
const FIVE_HOURS_MS = 5 * 3600000;

/** Readings saved by an earlier window of VS Code. Anything that is not a reading is dropped. */
export function savedPoints(raw: unknown): Point[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((p): p is Point => !!p && Number.isFinite(p.t) && Number.isFinite(p.pct));
}

/** Only the readings taken inside the 5-hour window that ends at `resetsAt`: older ones belong to a window already reset. */
export function sinceWindowStart(points: Point[], resetsAt: string | null): Point[] {
  const reset = resetsAt ? Date.parse(resetsAt) : NaN;
  return isNaN(reset) ? points : points.filter((p) => p.t >= reset - FIVE_HOURS_MS);
}

/** Percent per hour over the last `windowMin` minutes, from after the most recent reset. Null when under 2 points or under 15 min of span. */
export function ratePerHour(points: Point[], now: number, windowMin: number = RATE_WINDOW_MIN): number | null {
  const since = now - windowMin * 60000;
  let pts = points.filter((p) => p.t >= since && p.t <= now).sort((a, b) => a.t - b.t);
  for (let i = pts.length - 1; i > 0; i--) {
    if (pts[i].pct < pts[i - 1].pct) { pts = pts.slice(i); break; }
  }
  if (pts.length < 2) return null;
  const spanH = (pts[pts.length - 1].t - pts[0].t) / 3600000;
  if (spanH < 0.25) return null;
  return Math.max(0, (pts[pts.length - 1].pct - pts[0].pct) / spanH);
}

/** Add a reading to the series (skipping a repeat of the same timestamp) and drop points older than the rate window. */
export function pushPoint(points: Point[], p: Point, now: number): Point[] {
  const keep = points.filter((q) => q.t >= now - RATE_WINDOW_MIN * 60000 && q.t !== p.t);
  keep.push(p);
  return keep;
}

export type FiveState = 'ok' | 'warn' | 'exhausted';

export interface FiveCard {
  state: FiveState;
  /** short badge next to the number: '' | '!' (pace warning) | 'full' (limit reached). Never '?'. */
  badge: string;
  /** one line for the badge hover */
  badgeTitle: string;
  title: string;
}

function clock(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
function mins(m: number): string {
  const r = Math.max(0, Math.round(m));
  const h = Math.floor(r / 60), mm = r % 60;
  return h > 0 ? `${h}h ${mm}m` : `${mm}m`;
}

/** The 5h badges. Never '?': a question mark reads as "the strip does not know" (owner 12-18). */
export const WARN_BADGE = '!';
export const FULL_BADGE = 'full';

export function fiveHourCard(pct: number | null, resetsAt: string | null, rate: number | null, now: number): FiveCard {
  const reset = resetsAt ? Date.parse(resetsAt) : NaN;
  const toResetMin = isNaN(reset) ? NaN : (reset - now) / 60000;
  const lines: string[] = [];
  lines.push(`5-hour window: ${pct == null ? '?' : Math.round(pct) + '%'} used.`);
  lines.push(isNaN(reset) ? 'Resets: unknown.' : `Resets at ${resetClock(reset, now)} (in ${mins(toResetMin)}).`);
  let toLimitMin: number | null = null;
  if (rate != null && pct != null) {
    lines.push(`Current rate: ${rate.toFixed(1)}% per hour, based on last 3 h.`);
    if (rate > 0 && pct < 100) {
      toLimitMin = ((100 - pct) / rate) * 60;
      lines.push(`At this rate the limit is reached in about ${mins(toLimitMin)}.`);
    }
  } else {
    lines.push('Current rate: not enough readings in the last 3 h yet.');
  }
  if (pct != null && pct >= 100) {
    const tail = isNaN(reset) ? '' : ` resets in ${mins(toResetMin)} (${resetClock(reset, now)})`;
    // 0.4.18: 'full', and the reset countdown next to it stays on screen at every width (stripView). Was '?', read as "unknown".
    return { state: 'exhausted', badge: FULL_BADGE, badgeTitle: `Quota reached,${tail || ' reset time unknown'}.`, title: lines.join('\n') };
  }
  if (toLimitMin != null && !isNaN(toResetMin) && toLimitMin < toResetMin) {
    const at = resetClock(now + toLimitMin * 60000, now);
    return {
      state: 'warn',
      badge: WARN_BADGE,
      badgeTitle: `At your recent pace you would reach the 5-hour limit before it resets (about ${at}, in ~${mins(toLimitMin)}).`,
      title: lines.join('\n')
    };
  }
  return { state: 'ok', badge: '', badgeTitle: '', title: lines.join('\n') };
}

/** Hover for the "updated" dot: when the reading was written, where it came from, and whether it is stale. */
export function freshCard(writtenAt: string, stale: boolean, now: number, sourceName: string = 'the Claude Code status line'): string {
  const t = Date.parse(writtenAt);
  if (isNaN(t)) return NO_READING;
  const ago = Math.max(0, (now - t) / 60000);
  return [
    `Last reading: ${clock(t)} (${mins(ago)} ago), from ${sourceName}.`,
    stale
      ? `Status: STALE. The reading is from ${clock(t)}; waiting for a new reply. The status line updates only while a terminal Claude Code session is replying, so send a message there.`
      : 'Status: fresh.'
  ].join('\n');
}

/** Hover when the usage file does not exist: what to do, in order. */
export const NO_READING =
  'No usage reading yet. 1) Run "Claude Status Strip: Set up status line" and add the JSON it shows to ~/.claude/settings.json. 2) Open a terminal Claude Code session (run claude in a terminal) and send a message. The strip fills in after the first reply.';
