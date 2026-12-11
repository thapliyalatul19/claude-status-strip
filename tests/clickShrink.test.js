// A click inside the strip pane always shrinks it back; activations with no click keep the loop limits.
// Drives the pure guard and StripViewProvider with a fake clock and a fake panel. No real timers.
// Run: npm test (or node tests/clickShrink.test.js after npm run compile).
'use strict';
const assert = require('assert');
const Module = require('module');

const ran = [];
let gate = null; // when set, the first decreaseViewHeight waits for it
const vscode = {
  workspace: { getConfiguration: () => ({ get: () => undefined }) },
  commands: {
    executeCommand: async (c) => {
      ran.push(c);
      if (c === 'workbench.action.decreaseViewHeight') {
        if (gate) { const g = gate; gate = null; await g; }
        if (current && current.leaveActive === false) current.active = false;
      }
    }
  },
  window: {},
  ViewColumn: { Active: -1 }
};
const load = Module._load;
Module._load = function (req, ...rest) { return req === 'vscode' ? vscode : load.call(this, req, ...rest); };
const { ShrinkGuard, InputToken } = require('../out/shrinkGuard.js');
const { StripViewProvider } = require('../out/stripView.js');

let current = null;
function setup(leaveActive = false) {
  delete globalThis.__claudeStatusShrinkGuard;
  ran.length = 0;
  const panel = { active: true, leaveActive, visible: true, viewColumn: 2, webview: { options: {}, postMessage() {}, set html(v) { this.h = v; }, get html() { return this.h; } }, onDidChangeViewState: () => ({ dispose() {} }) };
  current = panel;
  const host = { views: new Set(), panel, attachPanel() {} };
  const p = new StripViewProvider(host);
  const timers = [];
  let now = 100000;
  p.clock = () => now;
  p.schedule = (f, ms) => timers.push({ f, ms });
  p.runNow = () => {}; // the immediate start after a click has its own tests (oneStepShrink.test.js)
  return { p, panel, timers, advance: (ms) => { now += ms; }, shrinks: () => ran.filter((c) => c === 'workbench.action.focusPreviousGroup').length };
}
async function activate(s, click) {
  s.panel.active = true;
  if (click) s.p.noteInput();
  await s.p.restoreLayout();
}

let n = 0, failed = 0;
async function t(name, f) {
  n++;
  try { await f(); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message.split('\n')[0]); }
}

(async () => {
  await t('(a) 5 clicks in one minute, each > 2 s after the last shrink: all 5 shrink', async () => {
    const s = setup();
    for (let i = 0; i < 5; i++) { s.advance(3000); await activate(s, true); }
    assert.strictEqual(s.shrinks(), 5);
  });

  await t('(b) a click 500 ms after a shrink ended shrinks', async () => {
    const s = setup();
    await activate(s, true);
    s.advance(500);
    await activate(s, true);
    assert.strictEqual(s.shrinks(), 2);
  });

  await t('(c) control: 5 activations without a click, > 2 s apart: exactly 3 shrink', async () => {
    const s = setup();
    for (let i = 0; i < 5; i++) { s.advance(3000); await activate(s, false); }
    assert.strictEqual(s.shrinks(), 3);
  });

  await t('(c) control: no click 500 ms after a shrink is refused', async () => {
    const s = setup();
    await activate(s, false);
    s.advance(500);
    await activate(s, false);
    assert.strictEqual(s.shrinks(), 1);
  });

  await t('(c) pure guard: a user start is not counted toward the cap', () => {
    const g = new ShrinkGuard(2000, 3);
    for (let i = 0; i < 5; i++) { assert.strictEqual(g.begin(i * 100, true).ok, true); g.end(i * 100 + 10); }
    assert.strictEqual(g.begin(10000).ok, true);
  });

  await t('pure guard: a user start still refuses while busy', () => {
    const g = new ShrinkGuard();
    assert.strictEqual(g.begin(0).ok, true);
    assert.match(g.begin(10, true).reason, /^busy/);
  });

  await t('(d) a click during a shrink: one more shrink when it ends with the strip active', async () => {
    const s = setup(true); // the strip stays active after the shrink
    let release;
    gate = new Promise((r) => (release = r));
    s.panel.active = true;
    const first = s.p.restoreLayout();
    await Promise.resolve();
    s.p.noteInput(); // arrives while busy
    await s.p.restoreLayout(); // refused: busy
    assert.strictEqual(s.shrinks(), 0);
    release();
    await first;
    assert.strictEqual(s.shrinks(), 1);
    assert.strictEqual(s.timers.length, 1);
    assert.strictEqual(s.timers[0].ms, 300);
    s.advance(300);
    s.timers[0].f();
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(s.shrinks(), 2);
    assert.strictEqual(s.timers.length, 1, 'the retry does not schedule another');
  });

  await t('(d) no click during the shrink: no extra shrink', async () => {
    const s = setup(true);
    let release;
    gate = new Promise((r) => (release = r));
    s.panel.active = true;
    const first = s.p.restoreLayout();
    await Promise.resolve();
    release();
    await first;
    assert.strictEqual(s.shrinks(), 1);
    assert.strictEqual(s.timers.length, 0);
  });

  await t('(e) entry with the panel not active does not consume the click', async () => {
    const s = setup();
    s.p.noteInput();
    s.panel.active = false;
    await s.p.restoreLayout();
    assert.strictEqual(s.shrinks(), 0);
    s.advance(1000);
    s.panel.active = true;
    await s.p.restoreLayout();
    assert.strictEqual(s.shrinks(), 1);
  });

  await t('(e) the click expires after 10 s', () => {
    const k = new InputToken();
    k.note(0);
    assert.strictEqual(k.pending(9999), true);
    assert.strictEqual(k.pending(10000), false);
  });

  await t('(e) two clicks make one token', () => {
    const k = new InputToken();
    k.note(0); k.note(5000);
    assert.strictEqual(k.pending(14000), true, 'second click refreshed the time');
    k.consume();
    assert.strictEqual(k.pending(14000), false, 'one consume clears both');
  });

  await t('the webview page posts input on every pointerdown, window capture phase', () => {
    const s = setup();
    s.p.adoptPanel(s.panel);
    assert.ok(/window\.addEventListener\('pointerdown',[^;]*cmd: 'input'[^;]*,\s*true\)/.test(s.panel.webview.html));
    const view = { webview: { options: {}, postMessage() {}, set html(v) { this.h = v; }, get html() { return this.h; } } };
    s.p.adoptView(view);
    assert.ok(view.webview.html.includes("cmd: 'input'"));
  });

  console.log(`clickShrink: ${n - failed}/${n} passed`);
  process.exit(failed ? 1 : 0);
})();
