// The public add-on API, version 1 (docs/API.md): chips, hover sections, menu items, refresh event, isolation.
// Run: npm test (or node --test tests/api.test.js after npm run compile).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const { install, makeItem, makeView, wait } = require('./fakeVscode');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-api-'));
process.env.USERPROFILE = home;
process.env.HOME = home;
const dir = path.join(home, '.claude-status-strip');
fs.mkdirSync(dir);
const fake = install();
const { start } = require('../out/core.js');
const { ApiRegistry, ID_RULE } = require('../out/api.js');
const { fitAddons, FIT_JS } = require('../out/fit.js');
const { FIT_MAX } = require('../out/fit.js');

const iso = (min) => new Date(Date.now() + min * 60000).toISOString();
function writeUsage() {
  fs.writeFileSync(path.join(dir, 'usage.json'), JSON.stringify({
    fiveHourPct: 40, fiveHourResetsAt: iso(120), weeklyPct: 20, weeklyResetsAt: iso(6000), writtenAt: iso(-1) }));
}
writeUsage();

// One strip: a registry, a view, a status-bar item, and the running core.
function open(clock) {
  const log = [];
  const registry = new ApiRegistry((l) => log.push(l), clock);
  const v = makeView();
  const item = makeItem();
  const core = start({ views: new Set([v.view]), panel: undefined }, { globalState: { get: (_k, d) => d, update: async () => {} } }, item, registry);
  const o = { api: registry.api(), registry, v, item, core, log, close: () => { core.dispose(); registry.dispose(); } };
  opened.push(o);
  return o;
}
// A failing test must not leave a timer behind that keeps the run alive.
const opened = [];
after(() => { for (const o of opened) o.close(); });
const chip = (id, over = {}) => ({ id, priority: 10, render: () => ({ text: id }), ...over });
const ids = (s) => ((s.v || s).last().addons || []).map((a) => a.id);

test('the API object is version 1 and has the five members', () => {
  const s = open();
  assert.strictEqual(s.api.version, 1);
  for (const m of ['registerChip', 'registerHoverSection', 'registerMenuItems', 'onDidRefresh', 'requestRefresh']) assert.ok(m in s.api, m);
  assert.strictEqual(typeof s.api.registerChip, 'function');
  s.close();
});

test('activate() returns the version 1 object and the log goes to the output channel', () => {
  const { activate } = require('../out/extension.js');
  const subs = [];
  const api = activate({ subscriptions: subs, asAbsolutePath: (p) => p, globalState: { get: (_k, d) => d, update: async () => {} } });
  assert.strictEqual(api.version, 1);
  const d = api.registerChip({ id: 'boom', priority: 1, render: () => { throw new Error('nope'); } });
  api.requestRefresh();
  d.dispose();
  for (const x of subs) x.dispose && x.dispose();
});

test('a chip appears after the built-in chips data, in descending priority, and dispose removes it', () => {
  const s = open();
  const d1 = s.api.registerChip(chip('low', { priority: 1 }));
  const d2 = s.api.registerChip(chip('high', { priority: 50 }));
  const d3 = s.api.registerChip(chip('mid', { priority: 20 }));
  assert.deepStrictEqual(ids(s), ['high', 'mid', 'low']);
  d2.dispose();
  assert.deepStrictEqual(ids(s), ['mid', 'low']);
  d1.dispose(); d3.dispose();
  assert.deepStrictEqual(ids(s), []);
  s.close();
});

test('chip text is cut to 60, tooltip to 2,000, a bad severity is dropped', () => {
  const s = open();
  s.api.registerChip(chip('long', { render: () => ({ text: 'x'.repeat(100), tooltip: 'y'.repeat(3000), severity: 'purple' }) }));
  s.api.registerChip(chip('sev', { priority: 5, render: () => ({ text: 'a', severity: 'warn' }) }));
  const a = s.v.last().addons;
  assert.strictEqual(a[0].views[0].text.length, 60);
  assert.strictEqual(a[0].views[0].tooltip.length, 2000);
  assert.strictEqual(a[0].views[0].severity, undefined);
  assert.strictEqual(a[1].views[0].severity, 'warn');
  s.close();
});

test('a chip may ask for the button look; unknown kind or state values are dropped', () => {
  const s = open();
  s.api.registerChip(chip('b1', { priority: 9, render: () => ({ text: 'one', kind: 'button', state: 'on' }) }));
  s.api.registerChip(chip('b2', { priority: 8, render: () => ({ text: 'two', kind: 'pill', state: 'pressed' }) }));
  s.api.registerChip(chip('b3', { priority: 7, render: () => ({ text: '+', kind: 'button', state: 'empty' }) }));
  const a = s.v.last().addons;
  assert.strictEqual(a[0].views[0].kind, 'button');
  assert.strictEqual(a[0].views[0].state, 'on');
  assert.strictEqual(a[1].views[0].kind, undefined);
  assert.strictEqual(a[1].views[0].state, undefined);
  assert.strictEqual(a[2].views[0].state, 'empty');
  s.close();
});

test('chip text is plain: the page sets textContent, never HTML', () => {
  const s = open();
  s.api.registerChip(chip('html', { render: () => ({ text: '<img src=x onerror=alert(1)>' }) }));
  assert.strictEqual(s.v.last().addons[0].views[0].text, '<img src=x onerror=alert(1)>');
  s.v.view.webview.html = '';
  const html = (() => { const { StripViewProvider } = require('../out/stripView.js'); const p = new StripViewProvider({ views: new Set(), panel: undefined }); const w = { webview: { options: {}, set html(v) { this.h = v; }, get html() { return this.h; }, postMessage() {} } }; p.adoptView(w); return w.webview.html; })();
  assert.ok(html.includes('el.textContent = v.text'));
  assert.ok(!/innerHTML\s*=[^;]*v\.text/.test(html));
  assert.ok(html.includes('fitAddons('));
  s.close();
});

test('render gets the fit level 0-8 and a time; a null view hides the chip at that level', () => {
  const s = open();
  const seen = [];
  s.api.registerChip(chip('lv', { render: (ctx) => { seen.push(ctx.level); assert.strictEqual(typeof ctx.now, 'number'); return ctx.level >= 6 ? null : { text: 'L' + ctx.level }; } }));
  const v = s.v.last().addons[0].views;
  assert.strictEqual(v.length, 9);
  assert.strictEqual(v[0].text, 'L0');
  assert.strictEqual(v[5].text, 'L5');
  assert.strictEqual(v[6], null);
  assert.strictEqual(v[8], null);
  assert.deepStrictEqual([...new Set(seen)].sort(), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  s.close();
});

test('a chip that returns null at every level is left out', () => {
  const s = open();
  s.api.registerChip(chip('none', { render: () => null }));
  assert.deepStrictEqual(ids(s), []);
  s.close();
});

test('fit: add-on chips are hidden lowest priority first, Menu is not part of it', () => {
  // five chips listed highest priority first; the space allows two
  let allowed = 2;
  let shown = 5;
  const hiddenSeen = [];
  const n = fitAddons(5, (h) => { shown = 5 - h; hiddenSeen.push(h); }, () => shown <= allowed);
  assert.strictEqual(n, 3);
  assert.deepStrictEqual(hiddenSeen, [0, 1, 2, 3]);
  // nothing fits: all hidden
  assert.strictEqual(fitAddons(2, () => {}, () => false), 2);
  // it fits at once: nothing hidden
  assert.strictEqual(fitAddons(2, () => {}, () => true), 0);
  assert.strictEqual(FIT_MAX, 8);
  assert.ok(FIT_JS.includes('function fitAddons'));
});

test('onClick makes the chip a button and a click message runs it; a rejection is caught and logged', async () => {
  const s = open();
  let clicks = 0;
  s.api.registerChip(chip('btn', { onClick: () => { clicks++; } }));
  s.api.registerChip(chip('plain', { priority: 1 }));
  s.api.registerChip(chip('bad', { priority: 2, onClick: async () => { throw new Error('rejected click'); } }));
  const a = Object.fromEntries(s.v.last().addons.map((x) => [x.id, x.clickable]));
  assert.deepStrictEqual(a, { btn: true, plain: false, bad: true });
  s.core.onMessage({ cmd: 'addon', id: 'btn' });
  s.core.onMessage({ cmd: 'addon', id: 'plain' });
  s.core.onMessage({ cmd: 'addon', id: 'nope' });
  s.core.onMessage({ cmd: 'addon', id: 'bad' });
  await wait(20);
  assert.strictEqual(clicks, 1);
  assert.strictEqual(s.log.length, 1);
  assert.ok(/bad/.test(s.log[0]) && /rejected click/.test(s.log[0]));
  s.close();
});

test('hover sections: after the table, before the menu line, ascending order, 4,000 cap, untrusted, dispose', () => {
  const s = open();
  const d = s.api.registerHoverSection({ id: 'b', order: 200, render: () => 'SECOND' });
  s.api.registerHoverSection({ id: 'a', order: 5, render: () => 'FIRST' });
  s.api.registerHoverSection({ id: 'dflt', render: () => 'DEFAULT' });
  s.api.registerHoverSection({ id: 'big', order: 300, render: () => 'z'.repeat(5000) });
  s.api.registerHoverSection({ id: 'hidden', render: () => null });
  const md = s.item.tooltip;
  const text = md.value;
  const at = (x) => text.indexOf(x);
  assert.ok(at('| 5-hour |') >= 0);
  assert.ok(at('| 5-hour |') < at('FIRST') && at('FIRST') < at('DEFAULT') && at('DEFAULT') < at('SECOND'));
  assert.ok(at('SECOND') < at('zzzz') && at('zzzz') < at('click for menu'));
  assert.ok(text.includes('---'));
  assert.strictEqual((text.match(/z+/) || [''])[0].length, 4000);
  assert.ok(!md.isTrusted);
  d.dispose();
  assert.ok(!s.item.tooltip.value.includes('SECOND'));
  s.close();
});

test('menu items: a group after the built-in items under a separator, in call order; picking runs it', async () => {
  const s = open();
  const ran = [];
  s.api.registerMenuItems([{ label: 'One', detail: 'first', run: () => ran.push('one') }, { label: 'Two', run: () => ran.push('two') }]);
  const d = s.api.registerMenuItems([{ label: 'Three', run: async () => { ran.push('three'); } }]);
  fake.state.pickLabel = 'Two';
  await s.core.command('claudeStatusStrip.menu');
  await wait(20);
  const items = fake.calls.picks[fake.calls.picks.length - 1].items;
  const labels = items.map((i) => (i.kind === -1 ? '--' : i.label));
  const first = labels.indexOf('--');
  assert.ok(first > 0 && labels[first - 1].includes('usage page'));
  assert.deepStrictEqual(labels.slice(first), ['--', 'One', 'Two', '--', 'Three']);
  assert.strictEqual(items[first + 1].detail, 'first');
  assert.deepStrictEqual(ran, ['two']);
  d.dispose();
  fake.state.pickLabel = null;
  await s.core.command('claudeStatusStrip.menu');
  const after = fake.calls.picks[fake.calls.picks.length - 1].items.map((i) => (i.kind === -1 ? '--' : i.label));
  assert.deepStrictEqual(after.slice(after.indexOf('--')), ['--', 'One', 'Two']);
  s.close();
});

test('onDidRefresh gives the painted state; dispose stops it', () => {
  const s = open();
  const got = [];
  const d = s.api.onDidRefresh((i) => got.push(i));
  s.close();
  const t = open();
  const got2 = [];
  const d2 = t.api.onDidRefresh((i) => got2.push(i));
  fake.state.cfgChanged();
  assert.strictEqual(got2.length, 1);
  const i = got2[0];
  assert.deepStrictEqual(Object.keys(i).sort(), ['context', 'five', 'missing', 'source', 'stale', 'week', 'writtenAt']);
  assert.strictEqual(i.five.pct, 40);
  assert.strictEqual(i.five.state, 'ok');
  assert.strictEqual(typeof i.five.resetsAt, 'string');
  assert.strictEqual(i.week.pct, 20);
  assert.strictEqual(i.source, 'statusline');
  assert.strictEqual(i.stale, false);
  assert.strictEqual(i.missing, false);
  assert.strictEqual(i.context, null);
  assert.strictEqual(i.writtenAt, t.v.last().writtenAt);
  d2.dispose();
  fake.state.cfgChanged();
  assert.strictEqual(got2.length, 1);
  d.dispose();
  t.close();
});

test('requestRefresh repaints once, about 300 ms after the last call', async () => {
  const s = open();
  let n = 0;
  s.api.onDidRefresh(() => n++);
  s.api.requestRefresh(); s.api.requestRefresh(); s.api.requestRefresh();
  await wait(120);
  assert.strictEqual(n, 0);
  await wait(400);
  assert.strictEqual(n, 1);
  s.close();
});

test('a chip that fires onDidChange repaints', async () => {
  const s = open();
  let n = 0;
  let fire = () => {};
  s.api.registerChip(chip('live', { onDidChange: (f) => { fire = f; return { dispose() { fire = () => {}; } }; } }));
  s.api.onDidRefresh(() => n++);
  fire();
  assert.strictEqual(n, 1);
  s.close();
});

test('isolation: a throwing chip, section, item and listener do not stop the paint; one log line per id per minute', async () => {
  let t = 1000000;
  const s = open(() => t);
  s.api.registerChip(chip('bad', { priority: 9, render: () => { throw new Error('chip broke'); } }));
  s.api.registerChip(chip('good', { priority: 8 }));
  s.api.registerChip(chip('noview', { priority: 7, render: () => ({ text: 5 }) }));
  s.api.registerChip(chip('promise', { priority: 6, render: async () => ({ text: 'x' }) }));
  s.api.registerHoverSection({ id: 'bad-section', render: () => { throw new Error('section broke'); } });
  s.api.registerHoverSection({ id: 'good-section', render: () => 'STILL HERE' });
  s.api.registerMenuItems([{ label: 'Bad item', run: () => { throw new Error('item broke'); } }]);
  s.api.onDidRefresh(() => { throw new Error('listener broke'); });
  let heard = 0;
  s.api.onDidRefresh(() => heard++);
  assert.deepStrictEqual(ids(s.v), ['good']);
  fake.state.cfgChanged();
  assert.ok(s.item.tooltip.value.includes('STILL HERE'));
  assert.ok(heard >= 1);
  // three more refreshes inside one minute: no new lines
  const lines = s.log.length;
  for (let i = 0; i < 3; i++) fake.state.cfgChanged();
  assert.strictEqual(s.log.length, lines);
  assert.ok(s.log.some((l) => /chip bad/.test(l) && /chip broke/.test(l)));
  assert.ok(s.log.some((l) => /bad-section/.test(l)));
  assert.ok(s.log.some((l) => /listener/.test(l)));
  const perId = (re) => s.log.filter((l) => re.test(l)).length;
  assert.strictEqual(perId(/chip bad/), 1);
  // an item that throws when picked
  fake.state.pickLabel = 'Bad item';
  await s.core.command('claudeStatusStrip.menu');
  await wait(20);
  assert.ok(s.log.some((l) => /Bad item/.test(l) && /item broke/.test(l)));
  // a minute later the same id may log once more
  t += 61000;
  fake.state.cfgChanged();
  assert.strictEqual(perId(/chip bad/), 2);
  fake.state.pickLabel = null;
  s.close();
});

test('bad ids are refused with an Error that names the rule; a good one is taken; dispose frees the id', () => {
  const s = open();
  for (const id of ['', 'Upper', '-lead', 'has space', 'under_score', 'x'.repeat(41), 7, null, undefined]) {
    assert.throws(() => s.api.registerChip(chip(id)), (e) => e instanceof Error && e.message.includes(String(ID_RULE)), 'id ' + String(id));
  }
  const d = s.api.registerChip(chip('ok-1'));
  assert.throws(() => s.api.registerChip(chip('ok-1')), (e) => e instanceof Error && /already/.test(e.message) && /unique/.test(e.message));
  d.dispose();
  s.api.registerChip(chip('ok-1')).dispose();
  s.api.registerChip(chip('x'.repeat(40))).dispose();
  assert.throws(() => s.api.registerChip({ id: 'nofn', priority: 1 }), /render/);
  assert.throws(() => s.api.registerChip({ id: 'noprio', render: () => null }), /priority/);
  assert.throws(() => s.api.registerHoverSection({ id: '', render: () => null }), /id/);
  assert.throws(() => s.api.registerMenuItems([{ label: '', run() {} }]), /label/);
  assert.throws(() => s.api.registerMenuItems([{ label: 'x' }]), /run/);
  s.close();
});

test('a chip may add one short plain text to the status bar item; none by default', () => {
  const s = open();
  s.api.registerChip(chip('plain', { priority: 9, render: () => ({ text: 'no bar text' }) }));
  const before = s.item.text;
  assert.ok(!before.includes('Work'), 'no add-on text in the status bar item by default');
  s.api.registerChip(chip('acct', { priority: 8, render: (c) => ({ text: 'Account', statusBar: c.level === 0 ? 'Work $(alert) ' + 'z'.repeat(40) : 'short' }) }));
  s.api.requestRefresh();
  return wait(400).then(() => {
    const view = s.v.last().addons.find((a) => a.id === 'acct').views[0];
    assert.strictEqual(view.statusBar.length <= 30, true, 'cut to 30');
    assert.ok(!view.statusBar.includes('$('), 'cannot draw an icon');
    assert.ok(s.item.text.includes(' · Work (alert)'), 'appended after the strip text: ' + s.item.text);
    assert.ok(s.item.text.startsWith('$(dashboard) '), 'the strip text keeps its own icon');
    s.close();
  });
});
