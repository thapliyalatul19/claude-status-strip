import { Settled, WAITING_TEXT, fmtCountdown, fmtPct } from './data';

/**
 * The status-bar item's text and background, as plain functions (no VS Code import) so tests can check them.
 * Text: usage numbers first, then the Context chip. Colour: usage at 85% used is amber, 90% red; the chip
 * is amber under 25% left, red under 10% left; a stale reading is amber. A missing reading is amber only
 * when there is no chip, because only then the bar says "set up status line".
 */
export type BarTone = 'none' | 'warning' | 'error';

export function barText(s: Settled, chipText: string | null, now: number = Date.now()): string {
  const part = (label: string, w: Settled['fiveHour']): string | null =>
    w.state === 'ok' ? `${label} ${fmtPct(w.pct)} (resets ${fmtCountdown(w.resetsAt, now)})` : w.state === 'waiting' && !s.missing ? `${label} waiting` : null;
  const parts = [part('5h', s.fiveHour), part('WK', s.weekly), chipText].filter((x): x is string => x !== null);
  return parts.length ? parts.join(' · ') : s.missing ? 'set up status line' : WAITING_TEXT;
}

export function barTone(s: Settled, chipLevel: 'ok' | 'warn' | 'over' | null): BarTone {
  const worst = Math.max(s.fiveHour.pct ?? 0, s.weekly.pct ?? 0);
  if (worst >= 90 || chipLevel === 'over') return 'error';
  if (worst >= 85 || chipLevel === 'warn' || s.stale && !s.missing || s.missing && chipLevel === null) return 'warning';
  return 'none';
}
