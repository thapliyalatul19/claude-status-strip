// The usage feed file another tool can write (docs/API.md section 6): the newer reading wins, a bad feed is ignored,
// the folder watcher repaints on either file, and a full refresh makes no network call.
// Run: npm test (or node --test tests/feed.test.js after npm run compile).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const { install, makeItem, makeView, wait } = require('./fakeVscode');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-feed-'));
process.env.USERPROFILE = home;
process.env.HOME = home;
const dir = path.join(home, '.claude-status-strip');
fs.mkdirSync(dir);
const statusFile = path.join(dir, 'usage.json');
const feedFile = path.join(dir, 'external-usage.json');
const fake = install();
const { start } = require('../out/core.js');
const { ApiRegistry } = require('../out/api.js');
const data = require('../out/data.js');

const iso = (min) => new Date(Date.now() + min * 60000).toISOString();
const rec = (five, week, writtenMin, extra = {}) => JSON.stringify({
  fiveHourPct: five, fiveHourResetsAt: iso(120), weeklyPct: week, weeklyResetsAt: iso(6000), writtenAt: iso(writtenMin), ...extra });
const put = (file, text) => fs.writeFileSync(file, text);
const clear = () => { for (const f of [statusFile, feedFile]) try { fs.unlinkSync(f); } catch { /* none */ } };

const opened = [];
after(() => { for (const o of opened) o.close(); });
function open() {
  const registry = new ApiRegistry();
  const v = makeView();
  const item = makeItem();
  const core = start({ views: new Set([v.view]), panel: undefined }, { globalState: { get: (_k, d) => d, update: async () => {} } }, item, registry);
  const infos = [];
  registry.api().onDidRefresh((i) => infos.push(i));
  const o = { v, item, core, infos, close: () => { core.dispose(); registry.dispose(); } };
  opened.push(o);
  return o;
}
/** The newest refresh, after a forced repaint. */
function paint(o) { fake.state.cfgChanged(); return o.infos[o.infos.length - 1]; }
const lastLine = (item) => item.tooltip.value.split('\n').filter((l) => /written/.test(l)).pop();

test('a feed newer than the status line wins: its numbers, source external, named in the hover', () => {
  clear(); put(statusFile, rec(40, 20, -10)); put(feedFile, rec(77, 55, -1, { source: 'external' }));
  const o = open();
  const i = paint(o);
  assert.strictEqual(i.five.pct, 77);
  assert.strictEqual(i.week.pct, 55);
  assert.strictEqual(i.source, 'external');
  assert.strictEqual(o.v.last().source, 'external');
  assert.ok(/usage feed file/.test(lastLine(o.item)), lastLine(o.item));
  assert.ok(/from the usage feed file/.test(o.v.last().freshTitle));
  o.close();
});

test('a feed older than the status line loses: the status-line numbers, source statusline', () => {
  clear(); put(statusFile, rec(40, 20, -1)); put(feedFile, rec(77, 55, -10, { source: 'external' }));
  const o = open();
  const i = paint(o);
  assert.strictEqual(i.five.pct, 40);
  assert.strictEqual(i.source, 'statusline');
  assert.ok(/Claude Code status line/.test(lastLine(o.item)));
  o.close();
});

test('only the feed exists: it works', () => {
  clear(); put(feedFile, rec(61, 33, -1, { source: 'external' }));
  const o = open();
  const i = paint(o);
  assert.strictEqual(i.missing, false);
  assert.strictEqual(i.five.pct, 61);
  assert.strictEqual(i.source, 'external');
  o.close();
});

test('only the status line exists: unchanged', () => {
  clear(); put(statusFile, rec(40, 20, -1));
  const o = open();
  assert.strictEqual(paint(o).source, 'statusline');
  o.close();
});

test('neither exists: missing, source null', () => {
  clear();
  const o = open();
  const i = paint(o);
  assert.strictEqual(i.missing, true);
  assert.strictEqual(i.source, null);
  o.close();
});

test('a corrupt feed is ignored and the status line is still used', () => {
  const bad = ['{not json', '[]', 'null', '{"fiveHourPct":9}', JSON.stringify({ writtenAt: 5 }), JSON.stringify({ fiveHourPct: 99, writtenAt: 'x'.repeat(70000) })];
  for (const text of bad) {
    clear(); put(statusFile, rec(40, 20, -2)); put(feedFile, text);
    const o = open();
    const i = paint(o);
    assert.strictEqual(i.five.pct, 40, text.slice(0, 30));
    assert.strictEqual(i.source, 'statusline');
    o.close();
  }
});

test('a feed over 64 KB is ignored even when it is valid JSON and newer', () => {
  clear(); put(statusFile, rec(40, 20, -5));
  put(feedFile, rec(88, 88, -1, { pad: 'x'.repeat(66000) }));
  assert.ok(fs.statSync(feedFile).size > 64 * 1024);
  const o = open();
  assert.strictEqual(paint(o).five.pct, 40);
  o.close();
});

test('the feed takes the same fields: Unix seconds for reset times, context ignored, source forced to external', () => {
  clear();
  const secs = Math.floor(Date.now() / 1000) + 7200;
  put(feedFile, JSON.stringify({ fiveHourPct: 12, fiveHourResetsAt: secs, weeklyPct: 3, weeklyResetsAt: secs + 86400, writtenAt: iso(-1), source: 'something', context: { modelId: 'x', windowSize: 5 } }));
  const r = data.readFeedFile(feedFile);
  assert.strictEqual(r.source, 'external');
  assert.strictEqual(r.context, null);
  assert.strictEqual(Date.parse(r.fiveHourResetsAt), secs * 1000);
  assert.strictEqual(data.readFeedFile(path.join(dir, 'nope.json')), null);
});

test('the default path is next to the status-line file, and the setting points elsewhere', () => {
  assert.strictEqual(data.feedPath(''), feedFile);
  assert.strictEqual(data.feedPath(undefined), feedFile);
  assert.strictEqual(data.feedPath('  '), feedFile);
  assert.strictEqual(data.feedPath(path.join(home, 'other', 'f.json')), path.join(home, 'other', 'f.json'));
  assert.strictEqual(data.feedPath('~/x/f.json'), path.join(home, 'x', 'f.json'));
  clear(); put(statusFile, rec(40, 20, -5));
  const elsewhere = path.join(home, 'elsewhere');
  fs.mkdirSync(elsewhere, { recursive: true });
  const custom = path.join(elsewhere, 'feed.json');
  put(custom, rec(70, 50, -1));
  fake.state.settings.usageFeedFile = custom;
  const o = open();
  const i = paint(o);
  assert.strictEqual(i.five.pct, 70);
  assert.strictEqual(i.source, 'external');
  fake.state.settings.usageFeedFile = '';
  assert.strictEqual(paint(o).five.pct, 40);
  o.close();
});

test('the newer of two readings: ties keep the status line, a bad time loses', () => {
  const a = { writtenAt: '2026-12-09T10:00:00Z', source: 'statusline' };
  const b = { writtenAt: '2026-12-09T10:00:00Z', source: 'external' };
  assert.strictEqual(data.newerReading(a, b), a);
  assert.strictEqual(data.newerReading(a, { ...b, writtenAt: '2026-12-09T10:00:01Z' }).source, 'external');
  assert.strictEqual(data.newerReading(a, { ...b, writtenAt: 'garbage' }), a);
  assert.strictEqual(data.newerReading({ ...a, writtenAt: 'garbage' }, b), b);
  assert.strictEqual(data.newerReading(null, null), null);
});

test('the folder watcher repaints on a change to the feed file and to the status-line file', async () => {
  clear(); put(statusFile, rec(40, 20, -1));
  const o = open();
  const before = o.infos.length;
  put(feedFile, rec(66, 44, 0, { source: 'external' }));
  for (let i = 0; i < 40 && o.infos.length === before; i++) await wait(50);
  assert.ok(o.infos.length > before, 'no repaint after the feed was written');
  assert.strictEqual(o.infos[o.infos.length - 1].five.pct, 66);
  const mid = o.infos.length;
  put(statusFile, rec(31, 21, 1));
  for (let i = 0; i < 40 && o.infos.length === mid; i++) await wait(50);
  assert.ok(o.infos.length > mid, 'no repaint after the status-line file was written');
  assert.strictEqual(o.infos[o.infos.length - 1].five.pct, 31);
  o.close();
});

test('a full refresh with both files makes zero network calls', () => {
  clear(); put(statusFile, rec(40, 20, -2)); put(feedFile, rec(77, 55, -1, { source: 'external' }));
  const http = require('http'), https = require('https'), net = require('net'), tls = require('tls');
  const hits = [];
  const saved = [];
  const stub = (obj, name, label) => {
    saved.push([obj, name, obj[name]]);
    obj[name] = function () { hits.push(label); throw new Error('network call: ' + label); };
  };
  for (const n of ['request', 'get']) { stub(http, n, 'http.' + n); stub(https, n, 'https.' + n); }
  for (const n of ['connect', 'createConnection']) { stub(net, n, 'net.' + n); }
  stub(net.Socket.prototype, 'connect', 'net.Socket.connect');
  stub(tls, 'connect', 'tls.connect');
  stub(globalThis, 'fetch', 'fetch');
  try {
    // The stubs do see a call (so a clean run means something).
    assert.throws(() => http.get('http://127.0.0.1:1/'));
    assert.throws(() => globalThis.fetch('http://127.0.0.1:1/'));
    assert.strictEqual(hits.length, 2);
    hits.length = 0;
    const o = open();
    const i = paint(o);
    paint(o);
    assert.strictEqual(i.source, 'external');
    assert.strictEqual(i.five.pct, 77);
    assert.deepStrictEqual(hits, []);
    o.close();
  } finally {
    for (const [obj, name, orig] of saved.reverse()) obj[name] = orig;
  }
});
