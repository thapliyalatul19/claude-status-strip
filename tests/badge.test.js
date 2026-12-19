// 0.4.18: no 5h badge is ever a bare '?' (owner 12-18: '5h 95% ?' read as "the strip does not know"), and while a
// badge is on, the 5h reset time is kept at every fit level in the webview script.
'use strict';
const assert = require('assert');
const { test } = require('node:test');
const { install } = require('./fakeVscode');
install();
const { fiveHourCard, WARN_BADGE, FULL_BADGE } = require('../out/quotaHover.js');
const { StripViewProvider } = require('../out/stripView.js');

const now = Date.parse('2030-01-01T12:00:00Z');
const inMin = (m) => new Date(now + m * 60000).toISOString();

test('no badge string is a question mark, in any state', () => {
  const cases = [
    fiveHourCard(70, inMin(120), 30, now), // warn
    fiveHourCard(100, inMin(120), 10, now), // exhausted, reset known
    fiveHourCard(100, null, 10, now), // exhausted, reset unknown
    fiveHourCard(100, inMin(120), null, now),
    fiveHourCard(40, inMin(120), null, now), // ok
    fiveHourCard(null, null, null, now)
  ];
  const states = new Set();
  for (const c of cases) {
    states.add(c.state);
    assert.ok(!/^\s*\?+\s*$/.test(c.badge), `badge for ${c.state} is '${c.badge}'`);
  }
  assert.deepStrictEqual([...states].sort(), ['exhausted', 'ok', 'warn'], 'all three states were exercised');
  assert.strictEqual(WARN_BADGE, '!');
  assert.strictEqual(FULL_BADGE, 'full');
  assert.strictEqual(fiveHourCard(70, inMin(120), 30, now).badge, '!');
  assert.strictEqual(fiveHourCard(100, inMin(120), 10, now).badge, 'full');
});

test('the webview keeps the 5h reset text while the badge is on (text and gauge styles)', () => {
  const html = new StripViewProvider({ views: new Set(), panel: undefined }).html(true);
  assert.match(html, /keep5 \? Math\.min\(level, 5\) : level/, 'text style keeps the reset');
  assert.match(html, /keep5 && e\.closest\('#g-5h'\) \? Math\.min\(level, 5\) : level/, 'bars and rings keep the reset');
});
