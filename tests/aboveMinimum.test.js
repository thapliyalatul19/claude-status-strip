// The strip is left a few pixels above its minimum height, a minimum layout is never stored, and a dragged size is kept.
// Fake clock, fake panel and scripted executeCommand: no real timers.
// Run: npm test (or node tests/aboveMinimum.test.js after npm run compile).
'use strict';
const assert = require('assert');
const Module = require('module');

const ran = [];
const script = { layout: null, getThrows: false, minAfterLoop: 35, loopSteps: 0 };
const vscode = {
  workspace: { getConfiguration: () => ({ get: () => undefined }) },
  commands: {
    executeCommand: async (c, arg) => {
      ran.push(c === 'vscode.setEditorLayout' ? { c, arg } : { c });
      if (c === 'vscode.getEditorLayout') {
        if (script.getThrows) throw new Error('no such command');
        return script.layout;
      }
      if (c === 'vscode.setEditorLayout') script.layout = arg;
      if (c === 'workbench.action.decreaseViewHeight') script.layout = lay(script.minAfterLoop);
    }
  },
  window: { createWebviewPanel: () => makePanel(), tabGroups: { all: [] } },
  ViewColumn: { Active: -1 }
};
const load = Module._load;
Module._load = function (req, ...rest) { return req === 'vscode' ? vscode : load.call(this, req, ...rest); };
const { StripViewProvider } = require('../out/stripView.js');

const names = () => ran.map((r) => r.c);
const count = (c) => names().filter((x) => x === c).length;
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
const lay = (strip, chat = 861 - strip) => ({ orientation: 1, groups: [{ size: strip }, { size: chat }] });

let handler = null;
function makePanel() {
  return {
    active: true, visible: true, viewColumn: 1, dispose() {},
    webview: { options: {}, postMessage() {}, set html(v) { this.h = v; }, get html() { return this.h; } },
    onDidChangeViewState: (f) => { handler = f; return { dispose() {} }; }
  };
}

function setup() {
  delete globalThis.__claudeStatusShrinkGuard;
  ran.length = 0;
  script.layout = lay(38);
  script.getThrows = false;
  script.minAfterLoop = 35;
  const panel = makePanel();
  const host = { views: new Set(), panel, attachPanel(p) { host.panel = p; } };
  const p = new StripViewProvider(host);
  let now = 100000;
  p.clock = () => now;
  p.schedule = () => {};
  p.adoptPanel(panel);
  return { p, panel, host, advance: (ms) => { now += ms; } };
}

let n = 0, failed = 0;
async function t(name, f) {
  n++;
  try { await f(); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message.split('\n')[0]); }
}

(async () => {
  await t('(a) placePanel: after the steps one setEditorLayout puts the strip at 41 and the chat 6 smaller', async () => {
    const s = setup();
    await s.p.openPanel('above');
    await flush();
    const sets = ran.filter((r) => r.c === 'vscode.setEditorLayout');
    assert.strictEqual(sets.length, 1);
    assert.deepStrictEqual(sets[0].arg, lay(41, 861 - 35 - 6));
    const lastStep = names().lastIndexOf('workbench.action.decreaseViewHeight');
    assert.ok(names().indexOf('vscode.setEditorLayout') > lastStep, 'set after the steps');
  });

  await t('(b) restore fallback loop: one setEditorLayout to 41 after the loop; minimum remembered', async () => {
    const s = setup();
    script.layout = lay(823, 38);
    s.p.noteInput();
    await flush();
    assert.strictEqual(count('workbench.action.decreaseViewHeight'), 30);
    const sets = ran.filter((r) => r.c === 'vscode.setEditorLayout');
    assert.strictEqual(sets.length, 1);
    assert.strictEqual(sets[0].arg.groups[0].size, 41);
    assert.strictEqual(s.p.minPx, 35);
  });

  await t('(c) a dragged size is kept: 10 clicks, no layout call, no step, focus runs, drag stored', async () => {
    const s = setup();
    s.p.minPx = 35;
    s.p.goodLayout = lay(41);
    script.layout = lay(160, 700);
    for (let i = 0; i < 10; i++) {
      ran.length = 0;
      s.advance(3000);
      s.p.noteInput();
      await flush();
      assert.strictEqual(count('vscode.setEditorLayout'), 0, 'click ' + i);
      assert.strictEqual(count('workbench.action.decreaseViewHeight'), 0);
      assert.ok(count('workbench.action.focusPreviousGroup') >= 1, 'focus command');
    }
    assert.deepStrictEqual(s.p.goodLayout, lay(160, 700));
  });

  await t('(d) a layout with the strip at its minimum is never stored', async () => {
    const s = setup();
    s.p.minPx = 35;
    script.layout = lay(35);
    await s.p.rememberIfSmall();
    assert.strictEqual(s.p.goodLayout, null);
    script.layout = lay(41);
    await s.p.rememberIfSmall();
    assert.deepStrictEqual(s.p.goodLayout, lay(41));
    const s2 = setup();
    s2.p.minPx = 35;
    script.layout = lay(823, 38);
    await s2.p.rememberIfSmall();
    assert.strictEqual(s2.p.goodLayout, null);
  });

  await t('(e) expanded strip, stored layout of the same shape: one setEditorLayout with it, no loop', async () => {
    const s = setup();
    s.p.minPx = 35;
    s.p.goodLayout = lay(41);
    script.layout = lay(823, 38);
    s.p.noteInput();
    await flush();
    const sets = ran.filter((r) => r.c === 'vscode.setEditorLayout');
    assert.strictEqual(sets.length, 1);
    assert.deepStrictEqual(sets[0].arg, lay(41));
    assert.strictEqual(count('workbench.action.decreaseViewHeight'), 0);
  });

  await t('(f) getEditorLayout throws at every read: nothing throws, the loop still runs', async () => {
    const s = setup();
    script.getThrows = true;
    s.p.noteInput();
    await flush();
    assert.ok(count('workbench.action.decreaseViewHeight') >= 1 || count('workbench.action.focusPreviousGroup') >= 1);
    const s2 = setup();
    script.getThrows = true;
    await s2.p.openPanel('below');
    await flush();
    assert.strictEqual(count('workbench.action.decreaseViewHeight'), 30);
    assert.strictEqual(count('vscode.setEditorLayout'), 0);
  });

  await t('(h) adopted panel, minimum unknown: steps run, one setEditorLayout with the strip at 41, minimum learned', async () => {
    const s = setup();
    assert.strictEqual(s.p.minPx, undefined);
    s.p.goodLayout = lay(35, 803);
    script.layout = lay(823, 15);
    s.p.noteInput();
    await flush();
    assert.ok(count('workbench.action.decreaseViewHeight') >= 1, 'steps ran');
    const sets = ran.filter((r) => r.c === 'vscode.setEditorLayout');
    assert.strictEqual(sets.length, 1);
    assert.strictEqual(sets[0].arg.groups[0].size, 41);
    assert.ok(names().indexOf('vscode.setEditorLayout') > names().lastIndexOf('workbench.action.decreaseViewHeight'), 'set after the steps');
    assert.strictEqual(s.p.minPx, 35);

    // (i) the minimum is known now: a second expand uses the stored layout, no steps
    s.p.goodLayout = lay(41, 797);
    ran.length = 0;
    script.layout = lay(823, 15);
    s.advance(3000);
    s.p.noteInput();
    await flush();
    const sets2 = ran.filter((r) => r.c === 'vscode.setEditorLayout');
    assert.strictEqual(sets2.length, 1);
    assert.strictEqual(sets2[0].arg.groups[0].size, 41);
    assert.strictEqual(count('workbench.action.decreaseViewHeight'), 0);
  });

  console.log(`aboveMinimum: ${n - failed}/${n} passed`);
  process.exit(failed ? 1 : 0);
})();
