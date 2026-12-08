/**
 * Gauge styles: "text" (unchanged default), "bars", "rings".
 * Pure functions, unit-tested in tests/gauges.test.js. The webview gets the SAME code: GAUGE_JS
 * is built from these functions' source, so what the tests check is what the strip runs.
 *
 *   fill        = percent USED (same number as the label; one % label per gauge, never inside the fill)
 *   time marker = fraction of the window elapsed (5h / WK only): bar tick or ring dot
 *   colour      = pace for 5h/WK (used <= elapsed ok, <= elapsed+10 warn, else crit)
 */

export type GaugeStyle = 'text' | 'bars' | 'rings';
export const GAUGE_STYLES: GaugeStyle[] = ['text', 'bars', 'rings'];
export const FIVE_HOUR_MS = 5 * 3600000;
export const WEEK_MS = 7 * 86400000;

export interface Gauge {
  id: string;
  label: string;          // visible: '5h', 'WK', 'Opus wk'
  name: string;           // spoken: '5 hour usage'
  pct: number | null;     // percent used
  elapsedPct: number | null; // percent of the window elapsed, null = no time marker
  reset: string;          // 'resets 3h 22m' or ''
  cls: string;            // ok | warn | hot | crit
  title?: string;
  /** the 5-hour warning / limit mark, same as in text mode */
  mark?: { text: string; state: string; title: string } | null;
}

export function normStyle(v: unknown): GaugeStyle {
  return v === 'bars' || v === 'rings' ? v : 'text';
}

export function nextStyle(v: unknown): GaugeStyle {
  const s = normStyle(v);
  return s === 'text' ? 'bars' : s === 'bars' ? 'rings' : 'text';
}

/** Percent of the window elapsed (0..100), null when the reset time is unknown. */
export function elapsedPct(resetsAtIso: string | null, windowMs: number, now: number): number | null {
  if (!resetsAtIso) return null;
  const t = Date.parse(resetsAtIso);
  if (isNaN(t)) return null;
  const left = Math.min(windowMs, Math.max(0, t - now));
  return ((windowMs - left) / windowMs) * 100;
}

/** Pace colour: green at or under the time line, amber up to 10 points over, red beyond. */
export function paceClass(used: number | null, elapsed: number | null): string {
  if (used == null) return 'ok';
  if (elapsed == null) return used >= 95 ? 'crit' : used >= 90 ? 'hot' : used >= 85 ? 'warn' : 'ok';
  if (used <= elapsed) return 'ok';
  if (used <= elapsed + 10) return 'warn';
  return 'crit';
}

export function gaugeAria(g: Gauge): string {
  let s = g.name + ' ' + (g.pct == null ? 'unknown' : Math.round(g.pct) + ' percent');
  if (g.elapsedPct != null) s += ', ' + Math.round(g.elapsedPct) + ' percent of window elapsed';
  if (g.reset) s += ', ' + g.reset.replace(/^resets /, 'resets in ').replace(/(\d+)([dhm])/g, '$1 $2');
  if (g.mark) s += ', warning: ' + g.mark.title;
  return s;
}

function esc(s: string): string {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as Record<string, string>)[c]);
}

/** One gauge as HTML for "bars" or "rings". The % label appears exactly once. */
export function gaugeHtml(style: GaugeStyle, g: Gauge): string {
  const p = g.pct == null ? 0 : Math.max(0, Math.min(100, g.pct));
  const label = g.pct == null ? '?' : Math.round(g.pct) + '%';
  const aria = esc(gaugeAria(g));
  const title = g.title ? ' title="' + esc(g.title) + '"' : '';
  const reset = g.reset ? '<span class="sub reset">' + esc(g.reset) + '</span>' : '';
  const head = '<span class="g-pct pct ' + g.cls + '" aria-hidden="true">' + label + '</span>' +
    (g.mark ? '<span class="qbadge ' + g.mark.state + '" id="q-' + g.id + '" title="' + esc(g.mark.title) + '">' + esc(g.mark.text) + '</span>' : '');
  if (style === 'rings') {
    const r = 8, c = 2 * Math.PI * r;
    const dash = ((p / 100) * c).toFixed(2) + ' ' + c.toFixed(2);
    let dot = '';
    if (g.elapsedPct != null) {
      const a = (g.elapsedPct / 100) * 2 * Math.PI - Math.PI / 2;
      dot = '<circle class="g-time" cx="' + (10 + r * Math.cos(a)).toFixed(2) + '" cy="' + (10 + r * Math.sin(a)).toFixed(2) + '" r="1.6"/>';
    }
    return '<span class="chip div gauge ring" id="g-' + g.id + '" role="img" aria-label="' + aria + '"' + title + '>' +
      '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><circle class="g-track" cx="10" cy="10" r="' + r + '"/>' +
      '<circle class="g-fill ' + g.cls + '" cx="10" cy="10" r="' + r + '" stroke-dasharray="' + dash + '" transform="rotate(-90 10 10)"/>' + dot + '</svg>' +
      '<span class="lbl" aria-hidden="true">' + esc(g.label) + '</span>' + head + reset + '</span>';
  }
  const tick = g.elapsedPct == null ? '' : '<i class="g-time" style="left:' + g.elapsedPct.toFixed(1) + '%"></i>';
  // text on one line, the bar UNDER it at the chip's full width.
  return '<span class="chip div gauge bar" id="g-' + g.id + '" role="img" aria-label="' + aria + '"' + title + '>' +
    '<span class="g-row"><span class="lbl" aria-hidden="true">' + esc(g.label) + '</span>' + head + reset + '</span>' +
    '<span class="g-track" aria-hidden="true"><b class="g-fill ' + g.cls + '" style="width:' + p.toFixed(1) + '%"></b>' + tick + '</span>' +
    '</span>';
}

/** CSS for both styles; theme tokens only. Ring is 20px, under the text row's line height + chip padding. */
export const GAUGE_CSS = `
  .gauge.bar { display: inline-flex; flex-direction: column; align-items: stretch; justify-content: center; gap: 3px; }
  .gauge.bar .g-row { display: flex; align-items: baseline; gap: 6px; white-space: nowrap; }
  .gauge.bar .g-track { display: block; width: auto; min-width: 96px; height: 4px; }
  .gauge .g-track { position: relative; display: inline-block; width: 64px; height: 6px; border-radius: 3px;
    background: color-mix(in srgb, var(--vscode-foreground) 18%, transparent); overflow: visible; }
  .gauge .g-fill { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 3px; }
  .gauge .g-time { position: absolute; top: -2px; bottom: -2px; width: 2px; margin-left: -1px; background: var(--vscode-foreground); opacity: 0.85; }
  .gauge.ring svg { display: block; flex: none; }
  .gauge.ring .g-track { fill: none; stroke: color-mix(in srgb, var(--vscode-foreground) 18%, transparent); stroke-width: 3; width: auto; height: auto; }
  .gauge.ring .g-fill { fill: none; stroke-width: 3; stroke-linecap: round; background: none; }
  .gauge.ring .g-fill.ok { stroke: var(--vscode-charts-green); }
  .gauge.ring .g-fill.warn { stroke: var(--vscode-charts-yellow); }
  .gauge.ring .g-fill.hot { stroke: var(--vscode-charts-orange); }
  .gauge.ring .g-fill.crit { stroke: var(--vscode-charts-red); }
  .gauge.ring .g-time { fill: var(--vscode-foreground); }
`;

/** The same functions as source for the webview script. */
export const GAUGE_JS = [normStyle, elapsedPct, paceClass, gaugeAria, esc, gaugeHtml]
  .map((f) => f.toString()).join('\n') + `\nconst FIVE_HOUR_MS = ${FIVE_HOUR_MS}, WEEK_MS = ${WEEK_MS};\n`;
