// Status-line script. Run: npm test (or node tests/statusline.test.js after npm run compile).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'bin', 'status-strip-statusline.js');
const sl = require(SCRIPT);
const data = require('../out/data.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'css-sl-'));
let n = 0;
const t = (name, f) => { try { f(); n++; } catch (e) { e.message = name + ': ' + e.message; throw e; } };

const now = Date.parse('2026-11-20T12:00:00Z');
const sec = (iso) => Math.floor(Date.parse(iso) / 1000);
const input = (rl) => JSON.stringify({ model: { id: 'x' }, rate_limits: rl });
const both = input({
  five_hour: { used_percentage: 42.4, resets_at: sec('2026-11-20T14:10:00Z') },
  seven_day: { used_percentage: 17, resets_at: sec('2026-11-24T16:00:00Z') }
});
const run = (stdin, args, file) => spawnSync(process.execPath, [SCRIPT, '--out', file, ...args], { input: stdin, encoding: 'utf8' });
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

t('both windows are recorded with ISO reset times', () => {
  const f = path.join(dir, 'a.json');
  const r = run(both, [], f);
  assert.strictEqual(r.status, 0);
  const rec = read(f);
  assert.strictEqual(rec.fiveHourPct, 42.4);
  assert.strictEqual(rec.fiveHourResetsAt, '2026-11-20T14:10:00.000Z');
  assert.strictEqual(rec.weeklyPct, 17);
  assert.strictEqual(rec.weeklyResetsAt, '2026-11-24T16:00:00.000Z');
  assert.strictEqual(rec.source, 'statusline');
  assert.ok(!isNaN(Date.parse(rec.writtenAt)));
  assert.match(r.stdout, /^5h 42% \(resets .*\) · WK 17% \(resets .*\)\n$/);
});

t('missing rate_limits: nothing is written and the line is plain', () => {
  const f = path.join(dir, 'b.json');
  const r = run(JSON.stringify({ model: { id: 'x' } }), [], f);
  assert.strictEqual(r.status, 0);
  assert.ok(!fs.existsSync(f));
  assert.strictEqual(r.stdout, 'Claude Code\n');
});

t('missing rate_limits keeps an earlier file untouched', () => {
  const f = path.join(dir, 'b2.json');
  run(both, [], f);
  const before = fs.readFileSync(f, 'utf8');
  run(JSON.stringify({}), [], f);
  assert.strictEqual(fs.readFileSync(f, 'utf8'), before);
});

t('one window absent: the other is recorded, the absent one is null', () => {
  const f = path.join(dir, 'c.json');
  const r = run(input({ five_hour: { used_percentage: 9, resets_at: Math.floor(Date.now() / 1000) + 3600 } }), [], f);
  const rec = read(f);
  assert.strictEqual(rec.fiveHourPct, 9);
  assert.strictEqual(rec.weeklyPct, null);
  assert.strictEqual(rec.weeklyResetsAt, null);
  assert.match(r.stdout, /^5h 9% /);
  assert.doesNotMatch(r.stdout, /WK/);
  const s = data.settle(data.readUsageFile(f), 30, Date.parse(rec.writtenAt));
  assert.strictEqual(s.weekly.state, 'absent');
  assert.strictEqual(s.fiveHour.state, 'ok');
});

t('bad input: not JSON, empty, non-numeric percent', () => {
  const f = path.join(dir, 'd.json');
  for (const bad of ['', 'not json', '[]', input({ five_hour: { used_percentage: 'a lot' } })]) {
    const r = run(bad, [], f);
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.stdout, 'Claude Code\n');
  }
  assert.ok(!fs.existsSync(f));
});

t('percent is clamped to 0-100', () => {
  const rec = sl.buildRecord(JSON.parse(input({ five_hour: { used_percentage: 130 }, seven_day: { used_percentage: -4 } })), now);
  assert.strictEqual(rec.fiveHourPct, 100);
  assert.strictEqual(rec.weeklyPct, 0);
});

t('reset already passed: the reader refuses to show the old number as current', () => {
  const f = path.join(dir, 'e.json');
  run(input({ five_hour: { used_percentage: 80, resets_at: sec('2026-11-20T10:00:00Z') }, seven_day: { used_percentage: 50, resets_at: sec('2026-11-25T10:00:00Z') } }), [], f);
  const s = data.settle(data.readUsageFile(f), 100000, now);
  assert.strictEqual(s.fiveHour.state, 'waiting');
  assert.strictEqual(s.fiveHour.pct, null);
  assert.strictEqual(s.weekly.state, 'ok');
  assert.strictEqual(s.weekly.pct, 50);
  assert.match(sl.statusLine({ fiveHourPct: 80, fiveHourResetsAt: '2026-11-20T10:00:00Z', weeklyPct: null }, now), /resets now/);
});

t('--then passes stdin through and prints the chained output', () => {
  const f = path.join(dir, 'g.json');
  const chained = `"${process.execPath}" -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write('CHAIN:'+JSON.parse(s).model.id))"`;
  const r = run(both, ['--then', chained], f);
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout, 'CHAIN:x');
  assert.strictEqual(read(f).fiveHourPct, 42.4);
});

t('--then that fails or prints nothing falls back to our line', () => {
  const f = path.join(dir, 'h.json');
  assert.match(run(both, ['--then', `"${process.execPath}" -e "process.exit(3)"`], f).stdout, /^5h 42%/);
  assert.match(run(both, ['--then', `"${process.execPath}" -e ""`], f).stdout, /^5h 42%/);
});

t('write is atomic: no temp file is left behind and the folder is created', () => {
  const sub = path.join(dir, 'nested', 'deeper');
  const f = path.join(sub, 'usage.json');
  run(both, [], f);
  assert.deepStrictEqual(fs.readdirSync(sub), ['usage.json']);
});

t('the script and the extension agree on the default file', () => {
  assert.strictEqual(path.resolve(sl.DEFAULT_FILE), path.resolve(data.USAGE_FILE));
});

t('output has no colour codes', () => {
  assert.doesNotMatch(run(both, [], path.join(dir, 'i.json')).stdout, /\x1b/);
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`statusline: ${n}/${n} passed`);
