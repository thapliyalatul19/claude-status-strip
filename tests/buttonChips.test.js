// Button chips (kind 'button'): the markup class per state, contrast, the unchanged plain chip, the tab title, and the shell staying put.
// Run: npm test (or node --test tests/buttonChips.test.js after npm run compile).
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const { install } = require('./fakeVscode');
install();
const { StripViewProvider, panelTitle } = require('../out/stripView.js');
const pkg = require('../package.json');

const html = new StripViewProvider({ views: new Set(), panel: undefined }).html(true);

// Run the page script against a stand-in document and paint one add-on chip; returns the created elements.
function paint(view, clickable) {
  const els = {};
  const made = [];
  const el = (id) => els[id] || (els[id] = { textContent: '', title: '', className: '', innerHTML: '', style: {}, addEventListener() {}, querySelectorAll: () => [], setAttribute() {}, appendChild(c) { made.push(c); }, clientWidth: 900, scrollWidth: 10 });
  const body = { classList: { contains: () => false, toggle() {} } };
  const handlers = {};
  const js = html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
  new Function('document', 'window', 'acquireVsCodeApi', 'setInterval', 'Date', js)(
    { getElementById: el, body, createElement: () => ({ className: '', textContent: '', title: '', addEventListener() {} }) },
    { addEventListener: (k, f) => { handlers[k] = f; } }, () => ({ postMessage() {} }), () => 0, Date);
  const soon = new Date(Date.now() + 200 * 60000).toISOString();
  const views = Array(9).fill(view);
  handlers.message({ data: { type: 'state', data: {
    fiveHour: { pct: 23, resetsAt: soon, state: 'ok' }, weekly: { pct: 61, resetsAt: soon, state: 'ok' },
    writtenAt: new Date().toISOString(), stale: false, staleMin: 30, five: null, freshTitle: '', context: null, gaugeStyle: 'text',
    addons: [{ id: 'a', clickable: !!clickable, priority: 1, placement: 'end', views }] } } });
  return made;
}

test('each button state draws its own class; the severity colour does not apply', () => {
  for (const state of ['on', 'off', 'empty']) {
    const [c] = paint({ text: 'x', kind: 'button', state, severity: 'error' });
    assert.strictEqual(c.className, 'chip addon btn-chip ' + state);
  }
  assert.strictEqual(paint({ text: 'x', kind: 'button' })[0].className, 'chip addon btn-chip off', 'no state reads as off');
  assert.strictEqual(paint({ text: 'x', kind: 'button', state: 'junk' })[0].className, 'chip addon btn-chip off');
});

test('a chip without kind renders exactly as before', () => {
  assert.strictEqual(paint({ text: 'x' })[0].className, 'chip div addon');
  assert.strictEqual(paint({ text: 'x', severity: 'warn' })[0].className, 'chip div addon warn');
  assert.strictEqual(paint({ text: 'x', state: 'on' })[0].className, 'chip div addon', 'state alone changes nothing');
});

test('the button rules copy the in-house look', () => {
  for (const frag of ['border: 1px solid', 'padding: 1px 8px', 'border-radius: 10px', 'font-weight: 600', 'opacity: 0.6', 'border-style: dashed', 'padding: 1px 6px',
    'var(--css-buttonOnBackground, var(--vscode-button-background))', 'var(--css-buttonOnForeground, var(--vscode-button-foreground))', 'var(--css-buttonBorder, ']) {
    assert.ok(html.includes(frag), frag);
  }
});

// WCAG contrast for the theme colours the button rules use.
const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const THEMES = {
  'Dark+': { editor: '#1e1e1e', foreground: '#cccccc', on: '#0e639c', onText: '#ffffff' },
  'Light+ (Light Modern button)': { editor: '#ffffff', foreground: '#3b3b3b', on: '#005fb8', onText: '#ffffff' }
};
test('contrast: filled and outlined buttons read at 4.5:1 or better in Dark+ and Light+', () => {
  for (const [name, t] of Object.entries(THEMES)) {
    assert.ok(ratio(t.on, t.onText) >= 4.5, name + ' on: ' + ratio(t.on, t.onText).toFixed(2));
    assert.ok(ratio(t.editor, t.foreground) >= 4.5, name + ' off text: ' + ratio(t.editor, t.foreground).toFixed(2));
  }
});

test('the editor tab title carries the version', () => {
  assert.strictEqual(panelTitle(), 'Claude Status Strip ' + pkg.version);
  const panel = { webview: { options: {}, html: '', postMessage() {} }, onDidChangeViewState: () => ({ dispose() {} }), title: 'Claude Status Strip' };
  new StripViewProvider({ views: new Set(), panel }).adoptPanel(panel);
  assert.strictEqual(panel.title, 'Claude Status Strip ' + pkg.version, 'an adopted panel gets the running version');
});

test('the shell did not change: out/api.js and out/extension.js match the 0.4.8 build', () => {
  const sum = (f) => require('crypto').createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', 'out', f))).digest('hex');
  const want = JSON.parse(fs.readFileSync(path.join(__dirname, 'shell-0.4.8.json'), 'utf8'));
  assert.strictEqual(sum('api.js'), want['api.js']);
  assert.strictEqual(sum('extension.js'), want['extension.js']);
});
