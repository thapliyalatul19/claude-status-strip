// Usage file reader and freshness rules. Run: npm test (or node tests/data.test.js after npm run compile).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const d = require('../out/data.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'css-data-'));
let n = 0;
const t = (name, f) => { try { f(); n++; } catch (e) { e.message = name + ': ' + e.message; throw e; } };
const now = Date.parse('2026-11-20T12:00:00Z');
const iso = (min) => new Date(now + min * 60000).toISOString();
const rec = (o) => ({ fiveHourPct: 40, fiveHourResetsAt: iso(120), weeklyPct: 10, weeklyResetsAt: iso(3000), source: 'statusline', writtenAt: iso(-1), ...o });
const write = (name, v) => { const f = path.join(dir, name); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v)); return f; };

t('missing file is null and both windows wait', () => {
  assert.strictEqual(d.readUsageFile(path.join(dir, 'nope.json')), null);
  const s = d.settle(null, 30, now);
  assert.strictEqual(s.missing, true);
  assert.strictEqual(s.fiveHour.state, 'waiting');
  assert.strictEqual(s.weekly.state, 'waiting');
});

t('corrupt, wrong-shape and empty files are null', () => {
  assert.strictEqual(d.readUsageFile(write('c1.json', '{not json')), null);
  assert.strictEqual(d.readUsageFile(write('c2.json', '[]')), null);
  assert.strictEqual(d.readUsageFile(write('c3.json', {})), null);
  assert.strictEqual(d.readUsageFile(write('c4.json', '')), null);
});

t('a good file round-trips', () => {
  const r = d.readUsageFile(write('ok.json', rec({})));
  assert.strictEqual(r.fiveHourPct, 40);
  assert.strictEqual(r.source, 'statusline');
  const s = d.settle(r, 30, now);
  assert.strictEqual(s.fiveHour.state, 'ok');
  assert.strictEqual(s.fiveHour.pct, 40);
  assert.strictEqual(s.stale, false);
});

t('Unix-seconds reset times are accepted too', () => {
  const r = d.readUsageFile(write('secs.json', rec({ fiveHourResetsAt: Math.floor((now + 3600000) / 1000) })));
  assert.strictEqual(Date.parse(r.fiveHourResetsAt), now + 3600000);
});

t('a window whose reset has passed is waiting, not a number', () => {
  const s = d.settle(rec({ fiveHourResetsAt: iso(-5) }) && d.parseReading(rec({ fiveHourResetsAt: iso(-5) })), 30, now);
  assert.strictEqual(s.fiveHour.state, 'waiting');
  assert.strictEqual(s.fiveHour.pct, null);
  assert.strictEqual(s.weekly.state, 'ok');
});

t('a window with no value is absent', () => {
  const s = d.settle(d.parseReading(rec({ weeklyPct: null, weeklyResetsAt: null })), 30, now);
  assert.strictEqual(s.weekly.state, 'absent');
});

t('stale after the limit, and when written in the future', () => {
  assert.strictEqual(d.settle(d.parseReading(rec({ writtenAt: iso(-31) })), 30, now).stale, true);
  assert.strictEqual(d.settle(d.parseReading(rec({ writtenAt: iso(-29) })), 30, now).stale, false);
  assert.strictEqual(d.settle(d.parseReading(rec({ writtenAt: iso(10) })), 30, now).stale, true);
});

t('formatting', () => {
  assert.strictEqual(d.fmtCountdown(iso(135), now), '2h 15m');
  assert.strictEqual(d.fmtCountdown(iso(3000), now), '2d 2h');
  assert.strictEqual(d.fmtCountdown(iso(-1), now), 'now');
  assert.strictEqual(d.fmtCountdown(null, now), '—');
  assert.strictEqual(d.fmtPct(null), '–');
  assert.strictEqual(d.fmtPct(41.6), '42%');
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`data: ${n}/${n} passed`);
