// Reset times name the day when the reset is not today. Fixed clock, local dates, so the time zone does not matter.
'use strict';
const assert = require('assert');
const { fmtResetClock } = require('../out/data.js');
const { fiveHourCard } = require('../out/quotaHover.js');

const at = (d, h, m) => new Date(2026, 11, d, h, m);
const now = at(8, 15, 0); // a Tuesday
const f = (when, from = now, locale = 'en-US') => fmtResetClock(when.toISOString(), from.getTime(), locale).replace(/\s/gu, ' ');

let failed = 0, n = 0;
const t = (name, fn) => { n++; try { fn(); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message.replace(/\n+/g, ' ')); } };

t('today: time only', () => assert.strictEqual(f(at(8, 18, 50)), '6:50 PM'));
t('just after midnight is another day', () => assert.strictEqual(f(at(9, 0, 10), at(8, 23, 50)), 'Wed 12:10 AM'));
t('four days ahead names the day', () => assert.strictEqual(f(at(12, 18, 50)), 'Sat 6:50 PM'));
t('a week ahead, same weekday as today, carries the date', () => assert.strictEqual(f(at(15, 14, 0)), 'Tue, Dec 15 2:00 PM'));
t('a reset that passed yesterday names the day', () => assert.strictEqual(f(at(7, 9, 5)), 'Mon 9:05 AM'));
t('the user locale is used', () => assert.match(f(at(12, 18, 50), now, 'de-DE'), /^Sa\.? 18:50$/));
t('nothing for no time or a bad time', () => { assert.strictEqual(fmtResetClock(null), ''); assert.strictEqual(fmtResetClock('x'), ''); });
t('the 5-hour card and limit mark name the day across midnight', () => {
  const from = at(8, 23, 0).getTime(), reset = at(9, 1, 0);
  const day = reset.toLocaleDateString([], { weekday: 'short' });
  const time = reset.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const c = fiveHourCard(100, reset.toISOString(), null, from);
  assert.ok(c.title.includes(`Resets at ${day} ${time} (in 2h 0m).`), c.title.split('\n')[1]);
  assert.ok(c.badgeTitle.includes(`(${day} ${time})`), c.badgeTitle);
});

if (failed) { console.error(`resetClock: ${failed} of ${n} FAILED`); process.exit(1); }
console.log(`resetClock: ${n}/${n} passed`);
