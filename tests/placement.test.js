// Add-on chip placement: 'start' draws before 5h, anything else stays at the end (docs/API.md section 1).
// Run: npm test (or node --test tests/placement.test.js after npm run compile).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const { install, makeItem, makeView, wait } = require('./fakeVscode');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-place-'));
process.env.USERPROFILE = home;
process.env.HOME = home;
const dir = path.join(home, '.claude-status-strip');
fs.mkdirSync(dir);
install();
const { start } = require('../out/core.js');
const { ApiRegistry } = require('../out/api.js');
const { StripViewProvider, splitAddons } = require('../out/stripView.js');

const iso = (min) => new Date(Date.now() + min * 60000).toISOString();
fs.writeFileSync(path.join(dir, 'usage.json'), JSON.stringify({
  fiveHourPct: 40, fiveHourResetsAt: iso(120), weeklyPct: 20, weeklyResetsAt: iso(6000), writtenAt: iso(-1) }));

const opened = [];
after(() => { for (const o of opened) o.close(); });
function open() {
  const registry = new ApiRegistry(() => undefined);
  const v = makeView();
  const item = makeItem();
  const core = start({ views: new Set([v.view]), panel: undefined }, { globalState: { get: (_k, d) => d, update: async () => {} } }, item, registry);
  const o = { api: registry.api(), registry, v, item, close: () => { core.dispose(); registry.dispose(); } };
  opened.push(o);
  return o;
}
const chip = (id, over = {}) => ({ id, priority: 10, render: () => ({ text: id }), ...over });

test('placement start is carried on the state; no field means end', () => {
  const s = open();
  s.api.registerChip(chip('first', { priority: 5, placement: 'start' }));
  s.api.registerChip(chip('plain', { priority: 4 }));
  s.api.registerChip(chip('endly', { priority: 3, placement: 'end' }));
  const a = s.v.last().addons;
  assert.deepStrictEqual(a.map((x) => [x.id, x.placement]), [['first', 'start'], ['plain', 'end'], ['endly', 'end']]);
  s.close();
});

test('any other placement value means end and registerChip does not throw', () => {
  const s = open();
  const bad = ['START', 'left', 1, null, {}, [], true];
  bad.forEach((v, i) => {
    assert.doesNotThrow(() => s.api.registerChip(chip('b' + i, { priority: 100 - i, placement: v })));
  });
  const a = s.v.last().addons;
  assert.strictEqual(a.length, bad.length);
  for (const x of a) assert.strictEqual(x.placement, 'end', x.id);
  s.close();
});

test('status bar suffixes stay in priority order whatever the placement', async () => {
  const s = open();
  s.api.registerChip(chip('low-start', { priority: 1, placement: 'start', render: () => ({ text: 'L', statusBar: 'LOWSTART' }) }));
  s.api.registerChip(chip('high-end', { priority: 9, render: () => ({ text: 'H', statusBar: 'HIGHEND' }) }));
  s.api.requestRefresh();
  await wait(400);
  const t = s.item.text;
  assert.ok(t.includes('HIGHEND') && t.includes('LOWSTART'), t);
  assert.ok(t.indexOf('HIGHEND') < t.indexOf('LOWSTART'), 'priority order: ' + t);
  s.close();
});

test('splitAddons hides from the low end across both groups', () => {
  const list = [
    { id: 'e50', placement: 'end' }, { id: 's30', placement: 'start' },
    { id: 'e20', placement: 'end' }, { id: 's10', placement: 'start' }];
  const ids = (r) => [r.start.map((x) => x.id), r.end.map((x) => x.id)];
  assert.deepStrictEqual(ids(splitAddons(list, 0)), [['s30', 's10'], ['e50', 'e20']]);
  assert.deepStrictEqual(ids(splitAddons(list, 1)), [['s30'], ['e50', 'e20']]);
  assert.deepStrictEqual(ids(splitAddons(list, 2)), [['s30'], ['e50']]);
  assert.deepStrictEqual(ids(splitAddons(list, 9)), [[], []]);
});

// Run the page script against a stand-in document that keeps the chips each box was given.
function runPage(pane, width, addons) {
  const w = { webview: { options: {}, set html(v) { this.h = v; }, get html() { return this.h; }, postMessage() {} } };
  const p = new StripViewProvider({ views: new Set(), panel: undefined });
  pane ? p.adoptPanel({ ...w, onDidChangeViewState: () => ({ dispose() {} }) }) : p.adoptView(w);
  const html = w.webview.html;
  const els = {};
  const boxes = () => ['addons-start', 'addons'].reduce((n, k) => n + (els[k] ? els[k].children.length : 0), 0);
  const el = (id) => els[id] || (els[id] = {
    textContent: '', title: '', className: '', innerHTML: '', style: {}, children: [], attrs: {},
    addEventListener() {}, querySelectorAll: () => [], setAttribute() {},
    appendChild(c) { this.children.push(c); },
    clientWidth: width, get scrollWidth() { return 100 + boxes() * 50; }
  });
  // textContent = '' on a box empties it, as in a real page
  const trap = (id) => { const e = el(id); let t = ''; Object.defineProperty(e, 'textContent', { get: () => t, set: (v) => { t = v; if (v === '') e.children.length = 0; } }); };
  const document = { getElementById: el, createElement: () => ({ className: '', textContent: '', addEventListener() {} }), body: { classList: { contains: (c) => html.includes('<body class="' + c + '">'), toggle() {} } } };
  trap('addons-start'); trap('addons');
  const handlers = {};
  const js = html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
  new Function('document', 'window', 'acquireVsCodeApi', 'setInterval', js)(document, { addEventListener: (k, f) => { handlers[k] = f; } }, () => ({ postMessage() {} }), () => 0);
  const soon = new Date(Date.now() + 200 * 60000).toISOString();
  handlers.message({ data: { type: 'state', data: {
    fiveHour: { pct: 23, resetsAt: soon, state: 'ok' }, weekly: { pct: 61, resetsAt: soon, state: 'ok' },
    writtenAt: new Date().toISOString(), stale: false, staleMin: 30, five: null, freshTitle: '', context: null, gaugeStyle: 'text', addons } } });
  const texts = (id) => els[id].children.map((c) => c.textContent);
  return { html, start: texts('addons-start'), end: texts('addons') };
}
const view = (text) => Array.from({ length: 9 }, () => ({ text }));
const chips = [
  { id: 'e50', priority: 50, clickable: false, placement: 'end', views: view('E50') },
  { id: 's10', priority: 10, clickable: false, placement: 'start', views: view('S10') }];

for (const pane of [false, true]) {
  test(`${pane ? 'editor pane' : 'side bar view'}: the start box comes before the 5h chip and the end box after the Updated chip`, () => {
    const r = runPage(pane, 5000, chips);
    assert.deepStrictEqual(r.start, ['S10']);
    assert.deepStrictEqual(r.end, ['E50']);
    const i = (s) => r.html.indexOf(s);
    assert.ok(i('id="addons-start"') > 0 && i('id="addons-start"') < i('id="c5"'), 'start box before the 5h chip');
    assert.ok(i('id="addons"') > i('id="fresh"'), 'end box after the Updated chip');
  });
}

test('narrow pane: the lower priority start chip is hidden before the higher priority end chip', () => {
  // scrollWidth is 100 + 50 per chip; width 160 allows one chip
  const r = runPage(true, 160, chips);
  assert.deepStrictEqual(r.start, [], 'start chip (priority 10) hidden first');
  assert.deepStrictEqual(r.end, ['E50']);
});
