// The look file: read, checked, posted to the strip, and re-read when it changes. Run: npm test (or node --test tests/lookFile.test.js after npm run compile).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const { install } = require('./fakeVscode');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-look-'));
process.env.USERPROFILE = home;
process.env.HOME = home;
const F = install();
const { startLook, checkLook, COLOR_TOKENS, LABEL_IDS } = require('../out/look.js');
after(() => fs.rmSync(home, { recursive: true, force: true }));

const file = path.join(home, 'look.json');
const write = (v) => fs.writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v));

function open(settingValue) {
  F.state.settings = { lookFile: settingValue };
  F.state.watchers = [];
  const msgs = [];
  const view = { webview: { postMessage: (m) => { msgs.push(m); return Promise.resolve(true); } } };
  const lines = [];
  const look = startLook({ views: new Set([view]), panel: undefined }, (l) => lines.push(l));
  return { msgs, lines, look, view, watcher: () => F.state.watchers[F.state.watchers.length - 1] };
}

test('a good file applies and is posted', () => {
  write({ version: 1, colors: { ok: '#112233', warn: 'rgb(1, 2, 3)', crit: 'var(--vscode-errorForeground)' }, labels: { menu: 'More' } });
  const o = open(file);
  assert.deepStrictEqual(o.msgs, [{ type: 'look', colors: { ok: '#112233', warn: 'rgb(1, 2, 3)', crit: 'var(--vscode-errorForeground)' }, labels: { menu: 'More' } }]);
  assert.deepStrictEqual(o.lines, []);
  o.look.dispose();
});

test('an unknown key is a warning and the rest still applies', () => {
  write({ version: 1, extra: 1, colors: { ok: '#abc', sparkle: '#fff' }, labels: { menu: 'Go', nope: 'x' } });
  const o = open(file);
  assert.deepStrictEqual(o.msgs[0].colors, { ok: '#abc' });
  assert.deepStrictEqual(o.msgs[0].labels, { menu: 'Go' });
  assert.strictEqual(o.lines.length, 3);
  assert.ok(o.lines.every((l) => /unknown/.test(l)));
  o.look.dispose();
});

test('a bad colour value skips that token only; markup and long labels are refused', () => {
  write({ version: 1, colors: { ok: 'red; background:url(x)', warn: '#fff', hot: 'url(http://x)', crit: 'var(--x)' }, labels: { menu: '<b>x</b>', weekly: 'y'.repeat(41), context: 'Ctx' } });
  const o = open(file);
  assert.deepStrictEqual(o.msgs[0].colors, { warn: '#fff' });
  assert.deepStrictEqual(o.msgs[0].labels, { context: 'Ctx' });
  assert.strictEqual(o.lines.length, 5);
  o.look.dispose();
});

test('bad JSON, wrong version and an oversize file keep the last good look', () => {
  write({ version: 1, colors: { ok: '#111' } });
  const o = open(file);
  assert.strictEqual(o.msgs.length, 1);
  write('{ not json');
  o.watcher().fire();
  write({ version: 2, colors: { ok: '#222' } });
  o.watcher().fire();
  write(JSON.stringify({ version: 1, labels: { menu: 'a' }, pad: 'x'.repeat(70 * 1024) }));
  o.watcher().fire();
  assert.strictEqual(o.msgs.length, 1);
  assert.strictEqual(o.lines.length, 3);
  o.look.dispose();
});

test('a file changed on disk is posted again with no reload', () => {
  write({ version: 1, colors: { ok: '#111' } });
  const o = open(file);
  write({ version: 1, colors: { ok: '#222' } });
  o.watcher().fire();
  assert.strictEqual(o.msgs.length, 2);
  assert.deepStrictEqual(o.msgs[1].colors, { ok: '#222' });
  assert.ok(!F.calls.commands.includes('workbench.action.reloadWindow'));
  o.look.dispose();
  assert.ok(o.watcher().disposed);
});

test('a view adopted later gets the current look', () => {
  write({ version: 1, labels: { menu: 'M' } });
  const o = open(file);
  const late = []; 
  o.look.post({ postMessage: (m) => { late.push(m); } });
  assert.strictEqual(late.length, 1);
  assert.deepStrictEqual(late[0].labels, { menu: 'M' });
  o.look.dispose();
});

test('setting empty: nothing is posted; clearing a used setting posts the empty look once', () => {
  const o = open('');
  assert.deepStrictEqual(o.msgs, []);
  assert.strictEqual(F.state.watchers.length, 0);
  o.look.dispose();
  write({ version: 1, colors: { ok: '#111' } });
  const p = open(file);
  assert.strictEqual(p.msgs.length, 1);
  F.state.settings.lookFile = '';
  F.state.cfgChanged();
  assert.deepStrictEqual(p.msgs[1], { type: 'look', colors: {}, labels: {} });
  assert.strictEqual(p.msgs.length, 2);
  p.look.dispose();
});

test('checkLook: the token lists and the page handler exist', () => {
  assert.strictEqual(checkLook('[]').look, null);
  assert.ok(Object.keys(COLOR_TOKENS).includes('ok') && Object.keys(LABEL_IDS).includes('menu'));
  const { StripViewProvider } = require('../out/stripView.js');
  const p = new StripViewProvider({ views: new Set(), panel: undefined });
  const html = p.html(false);
  assert.ok(html.includes("e.data.type === 'look'"));
  for (const t of Object.keys(COLOR_TOKENS)) assert.ok(html.includes('--css-' + t + ','), 'page uses --css-' + t);
  const script = /<script nonce="[^"]+">([\s\S]*)<\/script>/.exec(html)[1];
  assert.doesNotThrow(() => new (require('vm').Script)(script), 'the page script parses');
});
