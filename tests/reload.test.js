// Pace mark after a window reload: the saved 5-hour readings are enough, and readings from before a reset are not used.
// Run: npm test (or node tests/reload.test.js after npm run compile).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-reload-'));
process.env.USERPROFILE = home;
process.env.HOME = home;
const dir = path.join(home, '.claude-status-strip');
fs.mkdirSync(dir);

let repaint = null;
const vscode = {
  workspace: {
    getConfiguration: () => ({ get: (k, d) => (k === 'contextChipEnabled' || k === 'statusBarEnabled' ? false : d) }),
    onDidChangeConfiguration: (f) => { repaint = () => f({ affectsConfiguration: () => true }); return { dispose() {} }; }
  }
};
const load = Module._load;
Module._load = function (req, ...rest) { return req === 'vscode' ? vscode : load.call(this, req, ...rest); };
const { start } = require('../out/core.js');

const iso = (min) => new Date(Date.now() + min * 60000).toISOString();
function reading(pct, writtenMin, resetMin) {
  fs.writeFileSync(path.join(dir, 'usage.json'), JSON.stringify({
    fiveHourPct: pct, fiveHourResetsAt: iso(resetMin), weeklyPct: 61, weeklyResetsAt: iso(6000), writtenAt: iso(writtenMin) }));
}
// The extension's own saved state; it outlives the "window".
function memento(data = new Map()) {
  return { data, get: (k, d) => (data.has(k) ? JSON.parse(data.get(k)) : d), update: async (k, v) => { data.set(k, JSON.stringify(v)); } };
}
// One VS Code window: returns what the strip draws, and what the extension saved.
function open(state) {
  const posted = [];
  const view = { webview: { options: {}, html: '', postMessage: (m) => posted.push(m.data) } };
  const core = start({ views: new Set([view]), panel: undefined }, { globalState: state }, { hide() {}, show() {} });
  return { core, last: () => posted[posted.length - 1] };
}

let failed = 0, n = 0;
function t(name, f) {
  n++;
  try { f(); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message.split('\n')[0]); }
}

function twoReadingsThenReload(first, second, atReload) {
  const state = memento();
  reading(...first);
  const a = open(state);
  reading(...second);
  repaint();
  const before = a.last();
  a.core.dispose();
  if (atReload) reading(...atReload);
  const b = open(state);
  const after = b.last();
  b.core.dispose();
  return { before, after, state };
}

t('the pace mark is there right after a reload', () => {
  const r = twoReadingsThenReload([70, -30, 120], [88, -1, 120]);
  assert.strictEqual(r.before.five.state, 'warn');
  assert.strictEqual(r.after.five.state, 'warn');
  assert.strictEqual(r.after.five.badge, '?');
});
t('a reset time that moves by a few seconds is still the same window', () => {
  const r = twoReadingsThenReload([70, -30, 120], [88, -1, 120.1]);
  assert.strictEqual(r.after.five.state, 'warn');
});
t('readings from before the reset are never used', () => {
  // Saved: two readings of a window that ended 40 minutes ago. New window: one reading, higher than both.
  const r = twoReadingsThenReload([20, -90, -40], [40, -60, -40], [88, -1, 260]);
  assert.strictEqual(r.after.five.state, 'ok');
  assert.strictEqual(r.after.five.badge, '');
});
t('a window that has reset since the saved readings shows no mark', () => {
  const r = twoReadingsThenReload([70, -30, 120], [88, -10, 120], [88, -10, -5]);
  assert.strictEqual(r.after.fiveHour.state, 'waiting');
  assert.strictEqual(r.after.five, null);
});
t('damaged saved state is ignored', () => {
  for (const junk of ['"x"', '[null,1,{"t":"a","pct":5}]', '{}']) {
    const state = memento(new Map([['fiveHourSeries', junk]]));
    reading(88, -1, 120);
    const a = open(state);
    assert.strictEqual(a.last().five.state, 'ok');
    a.core.dispose();
  }
});
t('nothing is written outside the usage folder the test made', () => {
  assert.deepStrictEqual(fs.readdirSync(home), ['.claude-status-strip']);
  assert.deepStrictEqual(fs.readdirSync(dir), ['usage.json']);
});

fs.rmSync(home, { recursive: true, force: true });
if (failed) { console.error(`reload: ${failed} of ${n} FAILED`); process.exit(1); }
console.log(`reload: ${n}/${n} passed`);
