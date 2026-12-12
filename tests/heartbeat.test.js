// The window heartbeat: exact file shape, nothing with the setting empty, file removed on dispose, never throws.
// Run: npm test (or node --test tests/heartbeat.test.js after npm run compile).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const { startHeartbeat, ownVersion, HEARTBEAT_MS } = require('../out/heartbeat.js');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-hb-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const base = (folder, extra = {}) => ({ folder: () => folder, shellVersion: '0.4.11', coreVersion: '0.4.11', sessionId: 'sess-1', pid: 4242, now: () => new Date('2026-12-12T17:00:00.000Z'), setInterval: () => ({}), clearInterval: () => undefined, ...extra });

test('writes <pid>-claude-status-strip.json at once, with exactly the documented fields', () => {
  const dir = path.join(root, 'a');
  const hb = startHeartbeat(base(dir));
  const file = path.join(dir, '4242-claude-status-strip.json');
  assert.ok(fs.existsSync(file));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
    extension: 'claude-status-strip', shellVersion: '0.4.11', coreVersion: '0.4.11', pid: 4242, sessionId: 'sess-1', ts: '2026-12-12T17:00:00.000Z'
  });
  assert.deepStrictEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))), ['extension', 'shellVersion', 'coreVersion', 'pid', 'sessionId', 'ts']);
  assert.deepStrictEqual(fs.readdirSync(dir), ['4242-claude-status-strip.json'], 'no temporary file left');
  hb.dispose();
});

test('beats every 30 seconds and the time moves', () => {
  const dir = path.join(root, 'b');
  const timers = [];
  let t = Date.parse('2026-12-12T17:00:00.000Z');
  const hb = startHeartbeat(base(dir, { now: () => new Date(t), setInterval: (f, ms) => { timers.push({ f, ms }); return timers.length; } }));
  assert.strictEqual(timers.length, 1);
  assert.strictEqual(timers[0].ms, 30000);
  assert.strictEqual(HEARTBEAT_MS, 30000);
  t += 30000;
  timers[0].f();
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, '4242-claude-status-strip.json'), 'utf8')).ts, '2026-12-12T17:00:30.000Z');
  hb.dispose();
});

test('an empty setting writes nothing, and no folder is made', () => {
  const dir = path.join(root, 'never');
  const hb = startHeartbeat(base(''));
  hb.beat();
  assert.ok(!fs.existsSync(dir));
  assert.deepStrictEqual(fs.readdirSync(root).filter((n) => n === '4242-claude-status-strip.json'), []);
  hb.dispose();
});

test('dispose deletes the file and stops the timer', () => {
  const dir = path.join(root, 'c');
  let cleared = 0;
  const hb = startHeartbeat(base(dir, { clearInterval: () => { cleared++; } }));
  assert.ok(fs.existsSync(path.join(dir, '4242-claude-status-strip.json')));
  hb.dispose();
  assert.ok(!fs.existsSync(path.join(dir, '4242-claude-status-strip.json')));
  assert.strictEqual(cleared, 1);
  hb.beat(); // after dispose: nothing is written again
  assert.ok(!fs.existsSync(path.join(dir, '4242-claude-status-strip.json')));
});

test('the setting turned off removes the file; changed to another folder moves it', () => {
  const a = path.join(root, 'd1');
  const b = path.join(root, 'd2');
  let cur = a;
  const hb = startHeartbeat(base(null, { folder: () => cur }));
  assert.ok(fs.existsSync(path.join(a, '4242-claude-status-strip.json')));
  cur = b;
  hb.beat();
  assert.ok(!fs.existsSync(path.join(a, '4242-claude-status-strip.json')));
  assert.ok(fs.existsSync(path.join(b, '4242-claude-status-strip.json')));
  cur = '';
  hb.beat();
  assert.ok(!fs.existsSync(path.join(b, '4242-claude-status-strip.json')));
  hb.dispose();
});

test('an unwritable folder does not throw', () => {
  const blocker = path.join(root, 'file-not-folder');
  fs.writeFileSync(blocker, 'x');
  let hb;
  assert.doesNotThrow(() => { hb = startHeartbeat(base(path.join(blocker, 'inside'))); hb.beat(); });
  assert.doesNotThrow(() => hb.dispose());
  assert.doesNotThrow(() => startHeartbeat(base(null, { folder: () => { throw new Error('setting failed'); } })).dispose());
});

test('the core version comes from the package.json next to the running code', () => {
  assert.strictEqual(ownVersion(path.join(__dirname, '..', 'out')), require('../package.json').version);
  assert.strictEqual(ownVersion(path.join(root, 'nowhere', 'out')), '');
});
