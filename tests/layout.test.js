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
    const full = '~44% of full window · 437K / 1M · ~19 msgs headroom';
    assert.strictEqual(f.contextText(full, 0), full);
    assert.strictEqual(f.contextText(full, 1), '~44% of full window · 437K / 1M');
    assert.strictEqual(f.contextText(full, 4), '~44% of full window');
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
    assert.strictEqual(f.waitText('set up the status line, then reply in a terminal Claude Code session', 5, 'set up'), 'set up');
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
  // `nowMs` fixes the page's clock.
  function runPage(html, width, over, nowMs) {
    const els = {};
    const textWidth = () => ['p5', 'r5', 'pw', 'rw', 'pcx', 'age'].reduce((a, k) => a + (els[k] ? els[k].textContent.length : 0), 0) * 7;
    const el = (id) => els[id] || (els[id] = {
      textContent: '', title: '', className: '', innerHTML: '', style: {},
      addEventListener() {}, querySelectorAll: () => [], attrs: {}, setAttribute(k, v) { this.attrs[k] = v; },
      clientWidth: width, get scrollWidth() { return textWidth(); }
    });
    const body = { classList: { contains: (c) => html.includes('<body class="' + c + '">'), toggle() {} } };
    const handlers = {};
    const js = html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
    const PageDate = nowMs === undefined ? Date : class extends Date {
      constructor(...a) { super(...(a.length ? a : [nowMs])); }
      static now() { return nowMs; }
    };
    new Function('document', 'window', 'acquireVsCodeApi', 'setInterval', 'Date', js)(
      { getElementById: el, body }, { addEventListener: (k, f) => { handlers[k] = f; } }, () => ({ postMessage() {} }), () => 0, PageDate);
    const soon = new Date(Date.now() + 200 * 60000).toISOString();
    handlers.message({ data: { type: 'state', data: {
      fiveHour: { pct: 23, resetsAt: soon, state: 'ok' }, weekly: { pct: 61, resetsAt: soon, state: 'ok' },
      writtenAt: new Date().toISOString(), stale: false, staleMin: 30, five: null, freshTitle: '',
      context: { text: '~44% of full window · 437K / 1M · ~19 msgs headroom', tooltip: '', level: 'ok' }, gaugeStyle: 'text', ...over } } });
    return els;
  }
  await t('item 5: the text-mode ? mark has a spoken label equal to its hover; item 6: setup state names the next step', () => {
    const warn = { state: 'warn', badge: '?', badgeTitle: 'At your recent pace you would reach the 5-hour limit before it resets (about 3:20 PM).', title: 'card' };
    const els = runPage(viewHtml, 300, { five: warn });
    assert.strictEqual(els.q5.attrs['aria-label'], warn.badgeTitle);
    assert.strictEqual(els.q5.attrs.role, 'img');
    const none = runPage(viewHtml, 600, { missing: true, writtenAt: '', stale: true, fiveHour: { pct: null, resetsAt: null, state: 'waiting' }, weekly: { pct: null, resetsAt: null, state: 'waiting' }, context: null, freshTitle: 'No usage reading yet. 1) Run setup. 2) Open a terminal Claude Code session.' });
    assert.match(none.wait.textContent, /^set up the status line, then reply in a terminal Claude Code session$/);
    assert.match(none.wait.title, /1\) Run setup/);
    assert.match(none.fresh.title, /2\) Open a terminal Claude Code session/);
    const reset = runPage(viewHtml, 600, { fiveHour: { pct: null, resetsAt: new Date(Date.now() - 60000).toISOString(), state: 'waiting' } });
    assert.match(reset.wait.textContent, /^waiting for a terminal Claude Code reply$/);
    assert.match(reset.wait.title, /Send a message in a terminal Claude Code session/);
  });
  await t('the pane draws the numbers and shortens only as far as needed', () => {
    const wide = runPage(paneHtml, 2000);
    assert.strictEqual(wide.p5.textContent, '23%');
    assert.match(wide.pcx.textContent, /msgs headroom/);
    const narrow = runPage(paneHtml, 150);
    assert.strictEqual(narrow.p5.textContent, '23%');
    assert.strictEqual(narrow.pcx.textContent, '~44% of full window');
    const side = runPage(viewHtml, 150);
    assert.match(side.pcx.textContent, /msgs headroom/, 'the side bar shows everything');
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
        // After the focus goes back, the strip's size is looked at again (0.4.13): reading or setting the layout moves no focus.
        const moves = ran.filter((c) => !/^vscode\.(get|set)EditorLayout$/.test(c));
        assert.strictEqual(moves[moves.length - 1], back);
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

  const flat = css.replace(/\/\*[\s\S]*?\*\//g, '');
  await t('side bar: the gauges wrap like the text chips, and a long chip wraps; the pane stays one line', () => {
    assert.match(flat, /body:not\(\.pane\) #gauges\s*\{[^}]*display:\s*contents/);
    assert.match(flat, /body:not\(\.pane\) \.chip\s*\{[^}]*flex-wrap:\s*wrap[^}]*white-space:\s*normal/);
    assert.match(flat, /body:not\(\.pane\) \.gauge\.bar\s*\{[^}]*flex-wrap:\s*nowrap/);
    assert.match(flat, /body:not\(\.pane\) \.gauge\.bar \.g-row\s*\{[^}]*flex-wrap:\s*wrap/);
    assert.match(flat, /body\.pane \.row\s*\{[^}]*flex-wrap:\s*nowrap/);
    assert.match(flat, /\.chip\s*\{[^}]*white-space:\s*nowrap/);
  });
  const noReading = { pct: null, resetsAt: null, state: 'waiting' };
  await t('hover with no reading says so, without "never"', () => {
    const els = runPage(viewHtml, 300, { fiveHour: noReading, weekly: noReading, writtenAt: '', context: null });
    assert.strictEqual(els.p5.title, 'No reading of the 5-hour window yet. It appears after the next reply in a terminal Claude Code session.');
    assert.strictEqual(els.pw.title, 'No reading of the 7-day window yet. It appears after the next reply in a terminal Claude Code session.');
  });
  await t('hover after a reset names the reset time', () => {
    const gone = { pct: null, resetsAt: new Date(Date.now() - 60000).toISOString(), state: 'waiting' };
    const els = runPage(viewHtml, 300, { fiveHour: gone });
    assert.match(els.p5.title, /^The 5-hour window reset at \d.*\. Waiting for the next reply in a terminal Claude Code session to report it\.$/);
  });
  await t('each style says in its hover what its colour means', () => {
    const used = /Colour shows how much is used: green below 85%, yellow from 85%, orange from 90%, red from 95%\./;
    const pace = /Colour shows pace: green while the share used is no more than the share of time passed, yellow up to 10 points over, red beyond that\./;
    const text = runPage(viewHtml, 300);
    assert.match(text.p5.title, used);
    assert.match(text.pw.title, used);
    const card = runPage(viewHtml, 300, { five: { state: 'ok', badge: '', badgeTitle: '', title: 'card' } });
    assert.match(card.p5.title, /^card\n/);
    assert.match(card.p5.title, used);
    for (const gaugeStyle of ['bars', 'rings']) {
      const els = runPage(viewHtml, 300, { gaugeStyle, five: { state: 'ok', badge: '', badgeTitle: '', title: 'card' } });
      assert.match(els.p5.title, pace);
      assert.match(els.pw.title, pace);
      assert.doesNotMatch(els.pw.title, used);
      assert.match(els.pw.title, /^Colour shows pace:.*Example: 61% used with 40% of the week gone is ahead of pace, so the gauge is red\.\n/, 'pace wording and the example lead');
      assert.ok(els.gauges.innerHTML.includes('Colour shows pace'), 'the gauge hover carries it');
    }
    assert.doesNotMatch(runPage(viewHtml, 300, { fiveHour: noReading }).p5.title, /Colour/, 'no number, no colour sentence');
  });
  await t('the colour setting text says what the colour means', () => {
    const pkg = require('../package.json');
    const d = pkg.contributes.configuration.properties['claudeStatusStrip.gaugeStyle'].description;
    assert.match(d, /Colour: in text it shows how much is used; in bars and rings it shows pace/);
  });
  await t('the two Show Strip menu entries are worded the same way', () => {
    const core = fs.readFileSync(path.join(__dirname, '..', 'src', 'core.ts'), 'utf8');
    assert.match(core, /Show strip below the chat'/);
    assert.match(core, /Show strip above the chat'/);
  });

  const warn = { state: 'warn', badge: '?', badgeTitle: 'Predicted to reach limit in ~24m, before the window resets.', title: 'card' };
  const full = { state: 'exhausted', badge: '?', badgeTitle: 'Quota reached, resets in 1h 30m (6:50 PM).', title: 'card' };
  await t('bars and rings show the same 5-hour warning mark as text, in the pane (also narrow) and the side bar', () => {
    for (const gaugeStyle of ['bars', 'rings']) {
      for (const [html, width] of [[paneHtml, 2000], [paneHtml, 100], [viewHtml, 290]]) {
        for (const five of [warn, full]) {
          const g = runPage(html, width, { gaugeStyle, five }).gauges.innerHTML;
          const mark = `<span class="qbadge ${five.state}" id="q-5h" title="${five.badgeTitle}">?</span>`;
          assert.ok(g.includes(mark), `${gaugeStyle} ${five.state} mark`);
          assert.strictEqual(g.split('class="qbadge').length, 2, 'one mark, on the 5-hour gauge only');
          assert.ok(g.indexOf(mark) < g.indexOf('id="g-wk"'));
          assert.ok(g.match(/aria-label="([^"]*)"/)[1].includes(five.badgeTitle), 'screen readers hear the warning');
        }
      }
    }
  });
  await t('bars and rings show no mark when text mode shows none', () => {
    const ok = { state: 'ok', badge: '', badgeTitle: '', title: 'card' };
    for (const gaugeStyle of ['bars', 'rings']) {
      for (const over of [{ five: ok }, { five: null }, { five: warn, fiveHour: { pct: null, resetsAt: null, state: 'waiting' } }]) {
        assert.ok(!runPage(viewHtml, 290, { gaugeStyle, ...over }).gauges.innerHTML.includes('qbadge'));
      }
    }
  });
  await t('on light themes both marks are darkened with the theme text colour', () => {
    assert.match(css, /body\.vscode-light \.qbadge\.exhausted\s*\{\s*color:\s*color-mix\(in srgb, var\(--vscode-charts-red\) 85%, var\(--vscode-foreground\)\)/);
    assert.match(css, /body\.vscode-light \.qbadge\.warn\s*\{\s*color:\s*color-mix\(in srgb, var\(--vscode-charts-yellow\) 60%, var\(--vscode-foreground\)\)/);
  });
  await t('the tightest pane level also closes up the space inside a gauge, so the warning mark does not push WK off', () => {
    assert.match(css, /body\.pane\.tight \.gauge, body\.pane\.tight \.gauge \.g-row\s*\{\s*gap:\s*3px/);
    assert.match(css, /body\.pane\.tight \.gauge \.pct\s*\{\s*min-width:\s*0/);
  });
  await t('the hover names the day of a reset that is not today', () => {
    const now = new Date(2026, 11, 8, 15, 0).getTime();
    const sat = new Date(2026, 11, 12, 18, 50), today = new Date(2026, 11, 8, 18, 50);
    const time = sat.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const day = sat.toLocaleDateString([], { weekday: 'short' });
    const els = runPage(viewHtml, 300, { weekly: { pct: 61, resetsAt: sat.toISOString(), state: 'ok' }, fiveHour: { pct: 23, resetsAt: today.toISOString(), state: 'ok' } }, now);
    assert.ok(els.pw.title.includes(`Resets ${day} ${time}.`), els.pw.title.split(String.fromCharCode(10))[0]);
    assert.ok(els.p5.title.includes(`Resets ${time}.`), els.p5.title.split(String.fromCharCode(10))[0]);
  });

  await t('README says where the strip appears without Claude Code', () => {
    const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
    assert.match(readme, /Without the Claude Code extension[^\n]*Explorer/);
  });

  if (failed) { console.error(`layout: ${failed} of ${n} FAILED`); process.exit(1); }
  console.log(`layout: ${n}/${n} passed`);
})();
