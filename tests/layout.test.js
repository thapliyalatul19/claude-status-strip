// Strip layout: warning mark colours, one-line pane that shortens, no resize on a second "Show Strip".
// Run: npm test (or node tests/layout.test.js after npm run compile).
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

// Minimal stand-in for the vscode module: records the commands the strip runs.
const ran = [];
let created = null;
let keepEmptyGroups = false;
const vscode = {
  workspace: { getConfiguration: () => ({ get: () => (keepEmptyGroups ? false : undefined) }) },
  commands: { executeCommand: async (c) => { ran.push(c); } },
  window: { createWebviewPanel: () => (created = fakePanel(true)) },
  ViewColumn: { Active: -1 }
};
const load = Module._load;
Module._load = function (req, ...rest) { return req === 'vscode' ? vscode : load.call(this, req, ...rest); };
const { StripViewProvider } = require('../out/stripView.js');

function fakePanel(visible) {
  return {
    visible, active: false, viewColumn: 2, reveals: [], html: '',
    reveal(...a) { this.reveals.push(a); },
    webview: { options: {}, set html(v) { this.h = v; }, get html() { return this.h; }, postMessage() {} },
    onDidChangeViewState: () => ({ dispose() {} })
  };
}
function provider(panel) {
  const host = { views: new Set(), panel, attachPanel(p) { host.panel = p; } };
  return new StripViewProvider(host);
}

let failed = 0, n = 0;
async function t(name, f) {
  n++;
  try { await f(); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message.split('\n')[0]); }
}

(async () => {
  const panel = fakePanel(true), view = { webview: fakePanel(true).webview };
  const p = provider(undefined);
  p.adoptPanel(panel);
  p.adoptView(view);
  const paneHtml = panel.webview.html, viewHtml = view.webview.html;
  const css = paneHtml.match(/<style>([\s\S]*?)<\/style>/)[1];

  await t('no fill background reaches the warning or limit mark', () => {
    for (const cls of [['qbadge', 'warn'], ['qbadge', 'exhausted'], ['qbadge', 'ok']]) {
      for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)) {
        if (!/(^|;)\s*background(-color)?\s*:\s*(?!none|transparent)/.test(m[2])) continue;
        for (const sel of m[1].split(',').map((s) => s.trim())) {
          const hits = /^(\.[\w-]+)+$/.test(sel) && sel.slice(1).split('.').every((c) => cls.includes(c));
          assert.ok(!hits, `"${sel}" paints a background on .${cls.join('.')}`);
        }
      }
    }
  });
  await t('bar fills keep their colours', () => {
    for (const c of ['ok', 'warn', 'hot', 'crit']) assert.match(css, new RegExp('\\.g-fill\\.' + c + '\\s*\\{\\s*background:'));
  });

  await t('the background follows the VS Code theme, not the operating system', () => {
    assert.doesNotMatch(css, /color-scheme:\s*light dark/);
    assert.match(css, /body\.pane\s*\{[^}]*background:\s*var\(--vscode-editor-background\)/);
  });

  await t('the pane is one line, the side bar view still wraps', () => {
    assert.match(paneHtml, /<body class="pane">/);
    assert.match(viewHtml, /<body class="">/);
    assert.match(css, /body\.pane \.row\s*\{[^}]*flex-wrap:\s*nowrap/);
    assert.match(css, /#chips\s*\{\s*display:\s*contents/);
    assert.match(css, /\.row\s*\{[^}]*flex-wrap:\s*wrap/);
  });
  await t('Menu sits outside the part that shortens', () => {
    const chips = paneHtml.match(/<div id="chips">([\s\S]*?)<\/div>/)[1];
    assert.ok(chips.includes('id="c5"') && chips.includes('id="fresh"') && !chips.includes('id="gear"'));
  });
  await t('lower-priority text shortens or drops first', () => {
    const f = require('../out/fit.js');
    const full = '44% · 437K / 1M · ~19 msgs left';
    assert.strictEqual(f.contextText(full, 0), full);
    assert.strictEqual(f.contextText(full, 1), '44% · 437K / 1M');
    assert.strictEqual(f.contextText(full, 4), '44%');
    const over = '1.2M / 1M >100%, window size unknown or wrong';
    assert.strictEqual(f.contextText(over, 0), over);
    assert.strictEqual(f.contextText(over, 1), '1.2M / 1M >100%');
    assert.strictEqual(f.contextText(over, 4), '>100%');
    assert.strictEqual(f.resetText('resets 3h 19m', 1), 'resets 3h 19m');
    assert.strictEqual(f.resetText('resets 3h 19m', 2), '3h 19m');
    assert.strictEqual(f.resetText('resets 3h 19m', 6), '');
    assert.strictEqual(f.ageText(false, 'just now', 0), 'Updated just now');
    assert.strictEqual(f.ageText(false, 'just now', 3), 'just now');
    assert.strictEqual(f.ageText(false, 'just now', 7), '');
    assert.strictEqual(f.ageText(true, '45m ago', 3), 'stale 45m ago');
    assert.strictEqual(f.ageText(true, '45m ago', 8), 'stale', 'a stale reading always says so');
    const w = 'waiting for a terminal Claude Code reply';
    assert.strictEqual(f.waitText(w, 4), w);
    assert.strictEqual(f.waitText(w, 5), 'waiting');
  });
  await t('fit stops at the first level that fits and never passes the last', () => {
    const f = require('../out/fit.js');
    const tried = [];
    assert.strictEqual(f.fitLevel((l) => tried.push(l), () => tried.length >= 3), 2);
    assert.deepStrictEqual(tried, [0, 1, 2]);
    assert.strictEqual(f.fitLevel(() => {}, () => false), f.FIT_MAX);
  });
  await t('the page script parses and repaints on resize', () => {
    const js = paneHtml.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
    new Function(js);
    assert.match(js, /addEventListener\('resize'/);
  });

  // Run the page script against a stand-in document: a name that only exists in Node would throw here.
  function runPage(html, width) {
    const els = {};
    const textWidth = () => ['p5', 'r5', 'pw', 'rw', 'pcx', 'age'].reduce((a, k) => a + (els[k] ? els[k].textContent.length : 0), 0) * 7;
    const el = (id) => els[id] || (els[id] = {
      textContent: '', title: '', className: '', innerHTML: '', style: {},
      addEventListener() {}, querySelectorAll: () => [],
      clientWidth: width, get scrollWidth() { return textWidth(); }
    });
    const body = { classList: { contains: (c) => html.includes('<body class="' + c + '">'), toggle() {} } };
    const handlers = {};
    const js = html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
    new Function('document', 'window', 'acquireVsCodeApi', 'setInterval', js)(
      { getElementById: el, body }, { addEventListener: (k, f) => { handlers[k] = f; } }, () => ({ postMessage() {} }), () => 0);
    const soon = new Date(Date.now() + 200 * 60000).toISOString();
    handlers.message({ data: { type: 'state', data: {
      fiveHour: { pct: 23, resetsAt: soon, state: 'ok' }, weekly: { pct: 61, resetsAt: soon, state: 'ok' },
      writtenAt: new Date().toISOString(), stale: false, staleMin: 30, five: null, freshTitle: '',
      context: { text: '44% · 437K / 1M · ~19 msgs left', tooltip: '', level: 'ok' }, gaugeStyle: 'text' } } });
    return els;
  }
  await t('the pane draws the numbers and shortens only as far as needed', () => {
    const wide = runPage(paneHtml, 2000);
    assert.strictEqual(wide.p5.textContent, '23%');
    assert.match(wide.pcx.textContent, /msgs left/);
    const narrow = runPage(paneHtml, 150);
    assert.strictEqual(narrow.p5.textContent, '23%');
    assert.strictEqual(narrow.pcx.textContent, '44%');
    const side = runPage(viewHtml, 150);
    assert.match(side.pcx.textContent, /msgs left/, 'the side bar shows everything');
    assert.match(side.r5.textContent, /^resets /);
  });

  // A stand-in for an open pane: dispose() is how the extension takes it away before opening it elsewhere.
  function openPane(visible) {
    const p = fakePanel(visible);
    p.dispose = () => { p.disposed = true; ran.push('dispose'); };
    return p;
  }
  for (const [where, group, back] of [['above', 'workbench.action.newGroupAbove', 'workbench.action.focusBelowGroup'], ['below', 'workbench.action.newGroupBelow', 'workbench.action.focusAboveGroup']]) {
    await t(`Show Strip ${where} with a pane already open moves it ${where}, thin, and hands focus back`, async () => {
      for (const visible of [true, false]) {
        const open = openPane(visible);
        ran.length = 0; created = null;
        await provider(open).openPanel(where);
        assert.ok(open.disposed, 'the old pane is closed');
        assert.strictEqual(open.reveals.length, 0, 'reveal() restores the thin editor group to full height');
        assert.deepStrictEqual(ran.slice(0, 2), ['dispose', group]);
        assert.strictEqual(ran.filter((c) => c === 'workbench.action.decreaseViewHeight').length, 30);
        assert.strictEqual(ran[ran.length - 1], back);
        assert.ok(created, 'one new pane');
      }
    });
  }
  await t('with empty groups kept open, the old pane group is closed once its tab is gone', async () => {
    const open = openPane(true);
    const group = { viewColumn: 2, tabs: [{ label: 'Claude Status Strip' }] };
    const closed = [];
    keepEmptyGroups = true;
    vscode.window.tabGroups = { all: [group], close: async (g) => closed.push(g) };
    setTimeout(() => { group.tabs = []; }, 120);
    try {
      await provider(open).openPanel('above');
      assert.deepStrictEqual(closed, [group]);
    } finally { keepEmptyGroups = false; delete vscode.window.tabGroups; }
  });
  await t('two quick Show Strip commands leave one pane', async () => {
    const made = [];
    const make = vscode.window.createWebviewPanel;
    vscode.window.createWebviewPanel = () => { const p = openPane(true); made.push(p); return p; };
    try {
      const p = provider(undefined);
      await Promise.all([p.openPanel('above'), p.openPanel('below')]);
      assert.strictEqual(made.filter((x) => !x.disposed).length, 1);
    } finally { vscode.window.createWebviewPanel = make; }
  });
  await t('first Show Strip still makes a thin group', async () => {
    ran.length = 0;
    await provider(undefined).openPanel('below');
    assert.strictEqual(ran[0], 'workbench.action.newGroupBelow');
    assert.strictEqual(ran.filter((c) => c === 'workbench.action.decreaseViewHeight').length, 30);
    assert.match(created.webview.html, /<body class="pane">/);
  });

  await t('README says where the strip appears without Claude Code', () => {
    const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
    assert.match(readme, /Without the Claude Code extension[^\n]*Explorer/);
  });

  if (failed) { console.error(`layout: ${failed} of ${n} FAILED`); process.exit(1); }
  console.log(`layout: ${n}/${n} passed`);
})();
