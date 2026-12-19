// Hover cards + warn/exhausted. Run: npm test (or node tests/quotaHover.test.js after npm run compile).
const assert = require('assert');
const { ratePerHour, fiveHourCard, freshCard, pushPoint } = require('../out/quotaHover.js');
const now = Date.parse('2026-10-20T05:00:00Z');
const at = (minAgo, pct) => ({ t: now - minAgo * 60000, pct });
// 1 rate over the window: 20% -> 50% across 2 h = 15%/h; points older than 3 h ignored
assert.strictEqual(ratePerHour([at(300, 90), at(120, 20), at(60, 35), at(0, 50)], now), 15);
// 2 a window reset restarts the series (95 -> 5 drop)
assert.strictEqual(ratePerHour([at(150, 80), at(120, 95), at(60, 5), at(0, 15)], now), 10);
// 3 too little data -> null
assert.strictEqual(ratePerHour([at(5, 10), at(0, 11)], now), null);
assert.strictEqual(ratePerHour([at(0, 11)], now), null);
// 4 WARN when the limit comes before the reset; text says ~Nm
const resetIn2h = new Date(now + 120 * 60000).toISOString();
let c = fiveHourCard(70, resetIn2h, 30, now); // 30%/h -> 100% in 60 min < 120 min to reset
assert.strictEqual(c.state, 'warn');
assert.strictEqual(c.badge, '!');
assert.match(c.badgeTitle, /^At your recent pace you would reach the 5-hour limit before it resets \(about .+, in ~1h 0m\)\.$/);
assert.match(c.title, /based on last 3 h/);
// 5 RED CONTROL: same rate but reset comes first -> ok, no badge
c = fiveHourCard(70, new Date(now + 30 * 60000).toISOString(), 30, now);
assert.strictEqual(c.state, 'ok');
assert.strictEqual(c.badge, '');
// 6 EXHAUSTED at 100%: names the reset countdown
c = fiveHourCard(100, resetIn2h, 10, now);
assert.strictEqual(c.state, 'exhausted');
assert.match(c.badgeTitle, /Quota reached, resets in 2h 0m/);
// 7 no rate -> ok, says not enough readings
c = fiveHourCard(40, resetIn2h, null, now);
assert.strictEqual(c.state, 'ok');
assert.match(c.title, /not enough readings/);
// 8 update-dot card: last reading, source, status
assert.match(freshCard(new Date(now - 2 * 60000).toISOString(), false, now), /Last reading: .*status line\.\nStatus: fresh/);
// 9 pushPoint keeps one point per timestamp and drops points older than 3 h
let pts = pushPoint([at(200, 5), at(30, 10)], at(30, 10), now);
assert.deepStrictEqual(pts.map((p) => p.pct), [10]);
pts = pushPoint(pts, at(0, 12), now);
assert.strictEqual(pts.length, 2);
// 10 stale hover names the reading time and the next step; the no-reading hover lists the steps in order
const stale = freshCard(new Date(now - 90 * 60000).toISOString(), true, now);
assert.match(stale, /STALE. The reading is from .+; waiting for a new reply. .*terminal Claude Code session/);
const { NO_READING } = require('../out/quotaHover.js');
assert.match(NO_READING, /1\) Run "Claude Status Strip: Set up status line".*2\) Open a terminal Claude Code session/);
assert.strictEqual(freshCard('', false, now), NO_READING);
console.log('quotaHover: 10/10 passed');
