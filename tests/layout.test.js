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
const vscode = {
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

  await t('Show Strip again with the pane on screen leaves it alone', async () => {
    const open = fakePanel(true);
    ran.length = 0;
    await provider(open).openPanel('above');
    await provider(open).openPanel('below');
    assert.strictEqual(open.reveals.length, 0, 'reveal() restores the thin editor group to full height');
    assert.deepStrictEqual(ran, []);
  });
  await t('Show Strip with the pane hidden behind a tab brings it to the front as the active tab, so the shrink runs', async () => {
    const hidden = fakePanel(false);
    await provider(hidden).openPanel('below');
    assert.deepStrictEqual(hidden.reveals, [[2, false]]);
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
