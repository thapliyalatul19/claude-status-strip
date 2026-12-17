// Auto-open (claudeStatusStrip.autoOpen, default "below"): the strip pane opens by itself below the chat, once per
// window, the first time a Claude Code chat tab is the tab in front. Run: npm test.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const { install, makeItem, makeView, wait } = require('./fakeVscode');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-auto-'));
process.env.USERPROFILE = home;
process.env.HOME = home;
fs.mkdirSync(path.join(home, '.claude-status-strip'));
const fake = install();
const CHAT = 'mainThreadWebview-claudeVSCodePanel';
const STRIP = 'mainThreadWebview-claudeStatusStrip.panel';
const tabOf = (viewType) => ({ label: 't', input: { viewType } });

/** A window: `front` is the tab in front, `tabs` every open tab. fire() plays a tab change. */
function world(settings, front, tabs = front ? [front] : []) {
  fake.state.settings = { contextChipEnabled: false, statusBarEnabled: true, ...settings };
  fake.calls.commands.length = 0;
  const handlers = [];
  const group = { viewColumn: 1, activeTab: front, tabs };
  fake.vscode.window.tabGroups = {
    all: [group], activeTabGroup: group,
    onDidChangeTabs: (f) => { handlers.push(f); return { dispose() {} }; },
    onDidChangeTabGroups: (f) => { handlers.push(f); return { dispose() {} }; },
    close: async () => {}
  };
  const panels = [];
  fake.vscode.ViewColumn = { Active: -1 };
  fake.vscode.window.createWebviewPanel = () => {
    const p = { viewColumn: 1, active: false, visible: true, webview: { options: {}, html: '', postMessage: () => true, onDidReceiveMessage: () => ({ dispose() {} }) },
      onDidDispose: () => ({ dispose() {} }), onDidChangeViewState: () => ({ dispose() {} }), dispose() {}, reveal() {} };
    panels.push(p);
    return p;
  };
  const { start } = require('../out/core.js');
  const host = { views: new Set([makeView().view]), panel: undefined, attachPanel(p) { host.panel = p; } };
  const core = start(host, { globalState: { get: (_k, d) => d, update: async () => {} } }, makeItem());
  return { group, panels, host, fire: () => { for (const h of handlers) h(); }, close: () => core.dispose(), opens: (c) => fake.calls.commands.filter((x) => x === c).length };
}
const opened = [];
after(() => { for (const o of opened) o.close(); delete fake.vscode.window.tabGroups; });
const open = (...a) => { const w = world(...a); opened.push(w); return w; };

test('default: a chat tab in front opens the strip below it, once', async () => {
  const w = open({}, tabOf(CHAT));
  w.fire();
  await wait(60);
  assert.strictEqual(w.opens('workbench.action.newGroupBelow'), 1);
  assert.strictEqual(w.panels.length, 1);
  w.fire(); w.fire();
  await wait(60);
  assert.strictEqual(w.panels.length, 1, 'a second tab change must not open a second pane');
});

test('"above" opens above; "off" opens nothing', async () => {
  const a = open({ autoOpen: 'above' }, tabOf(CHAT));
  a.fire();
  await wait(60);
  assert.strictEqual(a.opens('workbench.action.newGroupAbove'), 1);
  assert.strictEqual(a.opens('workbench.action.newGroupBelow'), 0);
  const o = open({ autoOpen: 'off' }, tabOf(CHAT));
  o.fire();
  await wait(60);
  assert.strictEqual(o.panels.length, 0);
});

test('no chat tab in front: nothing opens until one is', async () => {
  const w = open({}, tabOf('some.other.view'));
  w.fire();
  await wait(60);
  assert.strictEqual(w.panels.length, 0);
  w.group.activeTab = tabOf(CHAT);
  w.fire();
  await wait(60);
  assert.strictEqual(w.panels.length, 1);
});

test('a strip pane that is already there (or being brought back) is not opened twice', async () => {
  const chat = tabOf(CHAT);
  const w = open({}, chat, [chat, tabOf(STRIP)]);
  w.fire();
  await wait(60);
  assert.strictEqual(w.panels.length, 0);
});
