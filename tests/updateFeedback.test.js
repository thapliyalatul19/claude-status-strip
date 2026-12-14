// Update chip feedback: the chip changes on the click, a second click does nothing, every stage logs a timestamp,
// and a folder still being written is looked for again. Run: npm test (or node --test tests/updateFeedback.test.js after npm run compile).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const { install, makeItem, wait } = require('./fakeVscode');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-fb-'));
process.env.USERPROFILE = home;
process.env.HOME = home;
const tmp = [home];
after(() => { for (const d of tmp) fs.rmSync(d, { recursive: true, force: true }); });

const F = install();
const { createCoreLoader, startUpdates } = require('../out/extension.js');
const { ApiRegistry } = require('../out/api.js');

const NAME = 'claude-status-strip';
const PUB = 'thapliyalatul19';
const CORE = "'use strict'; module.exports.start = () => ({ dispose() {}, viewAdded() {}, panelAdded() {}, onMessage() {}, command() {} });";
let parent = '';

function folder(dirName) {
  const root = path.join(parent, dirName);
  fs.mkdirSync(path.join(root, 'out', 'shared'), { recursive: true });
  fs.writeFileSync(path.join(root, 'out', 'core.js'), CORE);
  for (const f of ['extension.js', 'api.js']) fs.writeFileSync(path.join(root, 'out', f), '//');
  fs.writeFileSync(path.join(root, 'out', 'shared', 'update-check.js'), '//');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: NAME, version: '1' }));
  return root;
}
const ctx = (root) => ({ globalState: { get: (_k, d) => d, update: async () => {} }, extensionPath: root, asAbsolutePath: (r) => path.join(root, r), subscriptions: [], extension: { packageJSON: {} } });

/** A running 0.4.7 and a 0.4.8 build waiting in the update folder. `installFn` is what the install command does. */
function open(installFn, extra = {}) {
  parent = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-fb-ext-'));
  tmp.push(parent);
  const registry = new ApiRegistry(() => undefined);
  const root = folder(PUB + '.' + NAME + '-0.4.7-' + Math.random().toString(36).slice(2));
  const loader = createCoreLoader({ host: { views: new Set(), panel: undefined, attachPanel() {} }, context: ctx(root), statusItem: makeItem(), registry, log: () => undefined }, root, '0.4.7');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-fb-vsix-'));
  tmp.push(dir);
  fs.writeFileSync(path.join(dir, NAME + '-0.4.8.vsix'), 'x');
  F.state.settings['update.folder'] = dir;
  F.calls.commands.length = 0;
  F.vscode.commands.executeCommand = async (c) => { F.calls.commands.push(c); if (c === 'workbench.extensions.installExtension') await installFn(); };
  const logs = [];
  const sleeps = [];
  const upd = startUpdates({
    registry, packageJSON: { name: NAME, version: '0.4.7', publisher: PUB }, log: (l) => logs.push(l), loader,
    setInterval: () => ({}), clearInterval: () => undefined, setTimeout: () => ({}), clearTimeout: () => undefined,
    sleep: async (ms) => { sleeps.push(ms); },
    ...extra
  });
  const texts = () => registry.renderChips(Date.now()).map((c) => c.views[0].text);
  return { registry, loader, upd, logs, sleeps, texts, finish: () => { upd.dispose(); loader.dispose(); registry.dispose(); } };
}
const putInstalled = () => folder(PUB + '.' + NAME + '-0.4.8');
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z update: /;

test('the chip reads "Updating to" in the same tick as the click, while the install is still pending', async () => {
  let release;
  const o = open(() => new Promise((r) => { release = r; }));
  assert.deepStrictEqual(o.texts(), ['Update to 0.4.8']);
  o.registry.clickChip('update');
  assert.deepStrictEqual(o.texts(), ['Updating to 0.4.8...']);
  // Install returned, swap not done yet: the text moves on, it never goes back to "Update to".
  putInstalled();
  release();
  await wait(30);
  assert.ok(!o.texts().some((t) => t === 'Update to 0.4.8'), JSON.stringify(o.texts()));
  o.finish();
});

test('a second click during the install does nothing', async () => {
  let release;
  const o = open(() => new Promise((r) => { release = r; }));
  o.registry.clickChip('update');
  o.registry.clickChip('update');
  o.registry.clickChip('update');
  assert.strictEqual(F.calls.commands.filter((c) => c === 'workbench.extensions.installExtension').length, 1);
  putInstalled();
  release();
  await wait(30);
  o.finish();
});

test('after the install returned the chip says starting', async () => {
  let release;
  const o = open(() => new Promise((r) => { release = r; }), { sleep: () => new Promise(() => undefined) });
  o.registry.clickChip('update');
  release(); // no installed folder yet, so the swap waits in its first retry
  await wait(30);
  assert.deepStrictEqual(o.texts(), ['Updating to 0.4.8: starting...']);
  o.finish();
});

test('log lines carry a timestamp and come in order: click, install sent, install returned, swap start, found, core started', async () => {
  const o = open(async () => { putInstalled(); });
  o.registry.clickChip('update');
  await wait(30);
  const stamped = o.logs.filter((l) => ISO.test(l));
  assert.strictEqual(stamped.length, o.logs.length, 'every update line has the timestamp prefix: ' + JSON.stringify(o.logs));
  const want = ['click', 'install command sent', 'install command returned', 'swap start', 'installed folder found', 'core 0.4.8 started'];
  let at = -1;
  for (const w of want) {
    const i = stamped.findIndex((l, k) => k > at && l.includes(w));
    assert.ok(i > at, 'missing or out of order: ' + w + ' in ' + JSON.stringify(stamped));
    at = i;
  }
  assert.strictEqual(o.loader.version(), '0.4.8');
  o.finish();
});

test('a folder that appears after a few looks is still found: 500 ms apart, then the swap goes ahead', async () => {
  let looks = 0;
  const o = open(async () => undefined, { sleep: async (ms) => { looks++; if (looks === 3) putInstalled(); assert.strictEqual(ms, 500); } });
  o.registry.clickChip('update');
  await wait(30);
  assert.strictEqual(looks, 3);
  assert.strictEqual(o.loader.version(), '0.4.8');
  o.finish();
});

test('a folder that never appears: ten looks, nine waits, then "starts next open"', async () => {
  const o = open(async () => undefined);
  o.registry.clickChip('update');
  await wait(30);
  assert.strictEqual(o.sleeps.length, 9);
  assert.strictEqual(o.loader.version(), '0.4.7');
  assert.ok(o.logs.some((l) => l.includes('installed folder not found')));
  assert.ok(!o.texts().some((t) => t.startsWith('Updating')), JSON.stringify(o.texts()));
  o.finish();
});
