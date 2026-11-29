// Gauge styles. Run: npm test (or node tests/gauges.test.js after npm run compile).
const assert = require('assert');
const g = require('../out/gauges.js');
let n = 0; const t = (f) => { f(); n++; };
// style switching
t(() => { assert.strictEqual(g.normStyle(undefined), 'text'); assert.strictEqual(g.normStyle('bogus'), 'text'); assert.strictEqual(g.normStyle('rings'), 'rings'); });
t(() => { assert.strictEqual(g.nextStyle('text'), 'bars'); assert.strictEqual(g.nextStyle('bars'), 'rings'); assert.strictEqual(g.nextStyle('rings'), 'text'); assert.strictEqual(g.nextStyle(null), 'bars'); });
// pace colour edges
t(() => { assert.strictEqual(g.paceClass(33, 33), 'ok'); assert.strictEqual(g.paceClass(43, 33), 'warn'); assert.strictEqual(g.paceClass(43.1, 33), 'crit'); assert.strictEqual(g.paceClass(10, 33), 'ok'); });
t(() => { assert.strictEqual(g.paceClass(36, null), 'ok'); assert.strictEqual(g.paceClass(85, null), 'warn'); assert.strictEqual(g.paceClass(null, 50), 'ok'); });
// time marker position
const now = Date.parse('2026-10-20T12:00:00Z');
const in3h22 = new Date(now + (3 * 60 + 22) * 60000).toISOString();
t(() => { const e = g.elapsedPct(in3h22, g.FIVE_HOUR_MS, now); assert.ok(Math.abs(e - 32.667) < 0.01, String(e)); });
t(() => { assert.strictEqual(g.elapsedPct(null, g.WEEK_MS, now), null); assert.strictEqual(g.elapsedPct(new Date(now - 1).toISOString(), g.FIVE_HOUR_MS, now), 100); assert.strictEqual(g.elapsedPct(new Date(now + 9 * 3600000).toISOString(), g.FIVE_HOUR_MS, now), 0); });
const five = { id: '5h', label: '5h', name: '5 hour usage', pct: 11, elapsedPct: 32.667, reset: 'resets 3h 22m', cls: 'ok' };
t(() => { assert.match(g.gaugeHtml('bars', five), /class="g-time" style="left:32\.7%"/); assert.match(g.gaugeHtml('bars', five), /width:11\.0%/); });
t(() => { const h = g.gaugeHtml('rings', five); const m = h.match(/class="g-time" cx="([\d.]+)" cy="([\d.]+)"/); const a = 0.32667 * 2 * Math.PI - Math.PI / 2;
  assert.ok(Math.abs(+m[1] - (10 + 8 * Math.cos(a))) < 0.01 && Math.abs(+m[2] - (10 + 8 * Math.sin(a))) < 0.01); });
t(() => { const f = { ...five, id: 'sc', label: 'Opus wk', name: 'Opus weekly usage', elapsedPct: null, reset: '' };
  assert.doesNotMatch(g.gaugeHtml('bars', f), /g-time/); assert.doesNotMatch(g.gaugeHtml('rings', f), /g-time/); });
// aria-labels
t(() => { assert.strictEqual(g.gaugeAria(five), '5 hour usage 11 percent, 33 percent of window elapsed, resets in 3 h 22 m'); });
t(() => { assert.match(g.gaugeHtml('rings', five), /role="img" aria-label="5 hour usage 11 percent, 33 percent of window elapsed, resets in 3 h 22 m"/); });
t(() => { assert.strictEqual(g.gaugeAria({ name: 'Opus weekly usage', pct: 36, elapsedPct: null, reset: '' }), 'Opus weekly usage 36 percent'); });
// no duplicated %
t(() => { for (const s of ['bars', 'rings']) for (const p of [11, 51, 50, 36]) {
  const h = g.gaugeHtml(s, { ...five, pct: p }).replace(/aria-label="[^"]*"/, '').replace(/style="[^"]*"/g, '');
  assert.strictEqual((h.match(new RegExp('>' + p + '%<', 'g')) || []).length, 1, s + ' ' + p); } });
t(() => { assert.match(g.GAUGE_JS, /function gaugeHtml/); new Function(g.GAUGE_JS + '; return gaugeHtml;')(); });
console.log('gauges: ' + n + '/' + n + ' passed');
