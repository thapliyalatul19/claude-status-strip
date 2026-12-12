// A click-driven shrink is one setEditorLayout call, started without delay; the single-step loop is the fallback.
// Fake clock, fake panel and a captured schedule hook: no real timers.
// Run: npm test (or node tests/oneStepShrink.test.js after npm run compile).
'use strict';
const assert = require('assert');
const Module = require('module');

const ran = [];
const script = { layout: null, getThrows: false, sizeAfterStep: null };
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
      if (c === 'workbench.action.decreaseViewHeight' && current) current.active = false;
    }
  },
  window: {},
  ViewColumn: { Active: -1 }
};
const load = Module._load;
Module._load = function (req, ...rest) { return req === 'vscode' ? vscode : load.call(this, req, ...rest); };
const { StripViewProvider } = require('../out/stripView.js');

let current = null;
const names = () => ran.map((r) => r.c);
const count = (c) => names().filter((x) => x === c).length;
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
const small = (px) => ({ orientation: 1, groups: [{ size: 800 }, { size: px }] });
const big = () => ({ orientation: 1, groups: [{ size: 100 }, { size: 823 }] });

/** A provider with a panel in view column 2. The panel starts inactive; `fire` sends a view-state change to the handler. */
function setup() {
  delete globalThis.__claudeStatusShrinkGuard;
  ran.length = 0;
  script.layout = small(38);
  script.getThrows = false;
  let handler = null;
  const panel = {
    active: false, visible: true, viewColumn: 2,
    webview: { options: {}, postMessage() {}, set html(v) { this.h = v; }, get html() { return this.h; } },
    onDidChangeViewState: (f) => { handler = f; return { dispose() {} }; }
  };
  current = panel;
  const host = { views: new Set(), panel, attachPanel() {} };
  const p = new StripViewProvider(host);
  const timers = [];
  let now = 100000;
  p.clock = () => now;
  p.schedule = (f, ms) => timers.push({ f, ms });
  p.adoptPanel(panel);
  return {
    p, panel, timers, host,
    advance: (ms) => { now += ms; },
    fire: (active) => { panel.active = active; handler({ webviewPanel: panel }); }
  };
}

let n = 0, failed = 0;
async function t(name, f) {
  n++;
  try { await f(); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message.split('\n')[0]); }
}

(async () => {
  await t('(a) stored layout, same shape, click pending: one setEditorLayout, no steps, no delay, focus after', async () => {
    const s = setup();
    s.p.minPx = 30; // the minimum is known, so the stored layout is used
    // Learn the good layout: the panel goes inactive while small.
    s.fire(false);
    await flush();
    ran.length = 0;
    script.layout = big(); // the click grew the group; same shape
    s.p.noteInput(); // panel inactive: nothing starts yet
    s.fire(true);
    await flush();
    assert.strictEqual(s.timers.length, 0, 'no scheduled delay');
    assert.strictEqual(count('vscode.setEditorLayout'), 1);
    assert.deepStrictEqual(ran.find((r) => r.c === 'vscode.setEditorLayout').arg, small(38));
    assert.strictEqual(count('workbench.action.decreaseViewHeight'), 0);
    const i = names().indexOf('vscode.setEditorLayout');
    assert.ok(names().indexOf('workbench.action.focusPreviousGroup') > i, 'focus command after the layout');
  });

  await t('(b) noteInput while the panel is already active: a restore runs at once', async () => {
    const s = setup();
    s.p.minPx = 30;
    s.fire(false); await flush();
    ran.length = 0;
    script.layout = big();
    s.panel.active = true;
    s.p.noteInput();
    await flush();
    assert.strictEqual(s.timers.length, 0);
    assert.strictEqual(count('vscode.setEditorLayout'), 1);
    assert.ok(count('workbench.action.focusPreviousGroup') >= 1);
  });

  await t('(c) control: no click pending keeps the 300 ms schedule', async () => {
    const s = setup();
    s.fire(true);
    await flush();
    assert.strictEqual(s.timers.length, 1);
    assert.strictEqual(s.timers[0].ms, 300);
    assert.strictEqual(count('vscode.setEditorLayout'), 0);
  });

  await t('(d) a group was added: the steps run, no setEditorLayout, the new small layout is stored', async () => {
    const s = setup();
    s.fire(false); await flush();
    ran.length = 0;
    script.layout = { orientation: 1, groups: [{ size: 10 }, { size: 800 }, { size: 10 }] }; // shape changed, strip expanded
    s.p.noteInput();
    s.panel.active = true;
    // the steps make the strip's group small; the fake leaves the panel active so the loop runs to its end
    const origExec = vscode.commands.executeCommand;
    vscode.commands.executeCommand = async (c, a) => {
      if (c === 'workbench.action.decreaseViewHeight') { ran.push({ c }); script.layout = { orientation: 1, groups: [{ size: 500 }, { size: 35 }, { size: 400 }] }; return; }
      return origExec(c, a);
    };
    try {
      await s.p.restoreLayout();
    } finally { vscode.commands.executeCommand = origExec; }
    // the steps ran in full; the one layout call is the small lift above the minimum, not the stored layout
    assert.strictEqual(count('workbench.action.decreaseViewHeight'), 30);
    assert.strictEqual(count('vscode.setEditorLayout'), 1);
    // Next click: the stored layout is the new 3-group one.
    ran.length = 0;
    s.advance(3000);
    script.layout = { orientation: 1, groups: [{ size: 10 }, { size: 800 }, { size: 10 }] };
    s.panel.active = false;
    s.p.noteInput();
    s.panel.active = true;
    await s.p.restoreLayout();
    const set = ran.find((r) => r.c === 'vscode.setEditorLayout');
    assert.ok(set, 'setEditorLayout used with the new layout');
    assert.strictEqual(set.arg.groups.length, 3);
  });

  await t('(e) getEditorLayout throws: the steps run, restoreLayout does not throw', async () => {
    const s = setup();
    script.getThrows = true;
    s.p.noteInput();
    s.panel.active = true;
    await s.p.restoreLayout();
    assert.strictEqual(count('vscode.setEditorLayout'), 0);
    assert.ok(count('workbench.action.decreaseViewHeight') >= 1);
  });

  await t('(f) going inactive: strip leaf at 60 px is stored, at 500 px is not', async () => {
    const s = setup();
    s.p.minPx = 30;
    script.layout = { orientation: 1, groups: [{ size: 300 }, { size: 500 }] }; // the strip takes over half of its split
    s.fire(false); await flush();
    script.layout = big();
    s.p.noteInput(); s.panel.active = true; ran.length = 0;
    await s.p.restoreLayout();
    assert.strictEqual(count('vscode.setEditorLayout'), 0, '500 px was not stored');
    const s2 = setup();
    s2.p.minPx = 30;
    script.layout = small(60);
    s2.fire(false); await flush();
    script.layout = big();
    ran.length = 0;
    s2.p.noteInput(); s2.panel.active = true;
    await s2.p.restoreLayout();
    assert.strictEqual(count('vscode.setEditorLayout'), 1, '60 px was stored');
  });

  console.log(`oneStepShrink: ${n - failed}/${n} passed`);
  process.exit(failed ? 1 : 0);
})();
