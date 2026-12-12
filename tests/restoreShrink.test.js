// A strip pane VS Code brings back after a window start is shrunk once when its group came back large,
// without moving focus. Fake clock, fake panel, captured schedule hook: no real timers.
// Run: npm test (or node --test tests/restoreShrink.test.js after npm run compile).
'use strict';
const assert = require('assert');
const Module = require('module');
const { test } = require('node:test');

const ran = [];
const script = { layout: null };
const vscode = {
  workspace: { getConfiguration: () => ({ get: () => undefined }) },
  commands: {
    executeCommand: async (c, arg) => {
      ran.push(c === 'vscode.setEditorLayout' ? { c, arg } : { c });
      if (c === 'vscode.getEditorLayout') return script.layout;
      if (c === 'vscode.setEditorLayout') script.layout = arg;
    }
  },
  window: {},
  ViewColumn: { Active: -1 }
};
const load = Module._load;
Module._load = function (req, ...rest) { return req === 'vscode' ? vscode : load.call(this, req, ...rest); };
const { StripViewProvider } = require('../out/stripView.js');

const names = () => ran.map((r) => r.c);
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
const FOCUS = ['workbench.action.focusPreviousGroup', 'workbench.action.focusNextGroup', 'workbench.action.focusAboveGroup', 'workbench.action.focusBelowGroup', 'workbench.action.decreaseViewHeight'];

/** A provider with a restored panel in column 2 (strip below a 100-high chat is the second group). */
function setup({ layout, column = 2, visible = true, active = false }) {
  delete globalThis.__claudeStatusShrinkGuard;
  ran.length = 0;
  script.layout = layout;
  let handler = null;
  const panel = {
    active, visible, viewColumn: column,
    webview: { options: {}, postMessage() {}, set html(v) { this.h = v; }, get html() { return this.h; } },
    onDidChangeViewState: (f) => { handler = f; return { dispose() {} }; }
  };
  const host = { views: new Set(), panel, attachPanel() {} };
  const p = new StripViewProvider(host);
  const timers = [];
  let now = 100000;
  p.clock = () => now;
  p.schedule = (f, ms) => timers.push({ f, ms });
  return {
    p, panel, timers, host,
    adopt: () => p.adoptPanel(panel, true),
    runTimers: async () => { while (timers.length) { now += 2100; timers.shift().f(); await flush(); } },
    fire: (patch) => { Object.assign(panel, patch); handler({ webviewPanel: panel }); },
    advance: (ms) => { now += ms; }
  };
}
const sizeOf = (l, i) => l.groups[i].size;

test('a restored pane whose group is large: one setEditorLayout, no focus command, group made small', async () => {
  const s = setup({ layout: { orientation: 1, groups: [{ size: 100 }, { size: 823 }] } });
  s.adopt();
  assert.strictEqual(s.timers.length, 1, 'one look is scheduled');
  await s.runTimers();
  assert.strictEqual(names().filter((c) => c === 'vscode.setEditorLayout').length, 1);
  assert.deepStrictEqual(names().filter((c) => FOCUS.includes(c)), []);
  assert.ok(sizeOf(script.layout, 1) < sizeOf(script.layout, 0), JSON.stringify(script.layout));
  assert.ok(sizeOf(script.layout, 1) < 100, 'about 8% of the split');
  assert.strictEqual(sizeOf(script.layout, 0) + sizeOf(script.layout, 1), 923, 'the chat group gets the room');
  assert.strictEqual(s.panel.active, false, 'the pane did not become active');
});

test('a strip above the chat (column 1) is shrunk the same way', async () => {
  const s = setup({ column: 1, layout: { orientation: 1, groups: [{ size: 700 }, { size: 223 }] } });
  s.adopt();
  await s.runTimers();
  assert.ok(sizeOf(script.layout, 0) < 100, JSON.stringify(script.layout));
  assert.deepStrictEqual(names().filter((c) => FOCUS.includes(c)), []);
});

test('a restored pane whose group is already small is left alone', async () => {
  const s = setup({ layout: { orientation: 1, groups: [{ size: 885 }, { size: 38 }] } });
  s.adopt();
  await s.runTimers();
  assert.deepStrictEqual(names().filter((c) => c === 'vscode.setEditorLayout'), []);
  assert.deepStrictEqual(names().filter((c) => FOCUS.includes(c)), []);
});

test('the look happens once: a later view-state change does not shrink a group the user made large', async () => {
  const s = setup({ layout: { orientation: 1, groups: [{ size: 885 }, { size: 38 }] } });
  s.adopt();
  await s.runTimers();
  script.layout = { orientation: 1, groups: [{ size: 100 }, { size: 823 }] }; // the user dragged it big
  s.fire({ visible: true, active: false });
  await s.runTimers();
  assert.deepStrictEqual(names().filter((c) => c === 'vscode.setEditorLayout'), []);
});

test('a pane not on screen at the start is looked at when it first shows', async () => {
  const s = setup({ visible: false, layout: { orientation: 1, groups: [{ size: 100 }, { size: 823 }] } });
  s.adopt();
  await s.runTimers(); // all tries end without a look: not visible
  assert.deepStrictEqual(names().filter((c) => c === 'vscode.setEditorLayout'), []);
  s.fire({ visible: true });
  await s.runTimers();
  assert.strictEqual(names().filter((c) => c === 'vscode.setEditorLayout').length, 1);
  assert.deepStrictEqual(names().filter((c) => FOCUS.includes(c)), []);
});

test('a layout that is not ready yet is tried again', async () => {
  const s = setup({ layout: null });
  s.adopt();
  await s.runTimers(); // reads null each time, gives up after the tries
  assert.deepStrictEqual(names().filter((c) => c === 'vscode.setEditorLayout'), []);
  assert.ok(names().filter((c) => c === 'vscode.getEditorLayout').length > 1, 'looked more than once');
});

test('a pane that was not restored (opened by the command) gets no look', () => {
  const s = setup({ layout: { orientation: 1, groups: [{ size: 100 }, { size: 823 }] } });
  s.p.adoptPanel(s.panel);
  assert.strictEqual(s.timers.length, 0);
});

test('the one-shrink-at-a-time guard is kept: a running shrink makes the look wait', async () => {
  const s = setup({ layout: { orientation: 1, groups: [{ size: 100 }, { size: 823 }] } });
  const { sharedGuard } = require('../out/shrinkGuard.js');
  const g = sharedGuard();
  assert.ok(g.begin(s.p.clock(), true).ok); // another shrink is running
  s.adopt();
  s.timers.shift().f();
  await flush();
  assert.deepStrictEqual(names().filter((c) => c === 'vscode.setEditorLayout'), []);
  g.end(s.p.clock());
  await s.runTimers();
  assert.strictEqual(names().filter((c) => c === 'vscode.setEditorLayout').length, 1);
});

test('the restored size is between 60 and 90 px whatever the window height', async () => {
  for (const [chat, strip] of [[100, 823], [200, 1500], [40, 150]]) {
    const s = setup({ layout: { orientation: 1, groups: [{ size: chat }, { size: strip }] } });
    s.adopt();
    await s.runTimers();
    const got = sizeOf(script.layout, 1);
    assert.ok(got >= 60 && got <= 90, chat + '/' + strip + ' -> ' + got);
  }
});
