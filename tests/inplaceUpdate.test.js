// In-place update: the shell swaps the core without a window reload. Run: npm test (or node --test tests/inplaceUpdate.test.js after npm run compile).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const { install, makeItem, wait } = require('./fakeVscode');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-inplace-'));
process.env.USERPROFILE = home;
process.env.HOME = home;
fs.mkdirSync(path.join(home, '.claude-status-strip'));
const tmp = [home];
after(() => { for (const d of tmp) fs.rmSync(d, { recursive: true, force: true }); });

const F = install();
const { createCoreLoader, startUpdates, shellChanged, activate } = require('../out/extension.js');
const { ApiRegistry } = require('../out/api.js');

const NAME = 'claude-status-strip';
const PUB = 'thapliyalatul19';
const stats = { starts: 0, disposes: 0, loads: 0, throwOn: '' };
globalThis.__stripFixture = stats;

const FIXTURE_CORE = (label) => `
'use strict';
const s = globalThis.__stripFixture;
s.loads++;
module.exports.start = (host, ctx, item, registry) => {
  if (s.throwOn === ${JSON.stringify(label)}) throw new Error('bad core ${label}');
  s.starts++;
  const chip = registry.api().registerChip({ id: 'builtin', priority: 1, render: () => ({ text: 'core ${label}' }) });
  return { dispose() { s.disposes++; chip.dispose(); }, viewAdded() {}, panelAdded() {}, onMessage() {}, command() {} };
};
`;

const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-inplace-ext-'));
tmp.push(parent);
/** One fake installed extension folder. `shell` changes a shell file's bytes. */
function folder(dirName, label, shell = 'a', fields = { contributes: { commands: [] } }) {
  const root = path.join(parent, dirName);
  fs.mkdirSync(path.join(root, 'out', 'shared'), { recursive: true });
  fs.writeFileSync(path.join(root, 'out', 'core.js'), FIXTURE_CORE(label));
  fs.writeFileSync(path.join(root, 'out', 'extension.js'), '// shell ' + shell);
  fs.writeFileSync(path.join(root, 'out', 'api.js'), '// api');
  fs.writeFileSync(path.join(root, 'out', 'shared', 'update-check.js'), '// check');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: NAME, version: '1', ...fields }));
  return root;
}
const reset = () => { stats.starts = 0; stats.disposes = 0; stats.loads = 0; stats.throwOn = ''; };
const host = () => ({ views: new Set(), panel: undefined, attachPanel() {} });
const ctx = (root) => ({ globalState: { get: (_k, d) => d, update: async () => {} }, extensionPath: root, asAbsolutePath: (r) => path.join(root, r), subscriptions: [], extension: { packageJSON: {} } });
const chips = (registry) => registry.renderChips(Date.now());
const texts = (registry) => chips(registry).map((c) => c.views[0].text);
const tips = (registry) => chips(registry).map((c) => c.views[0].tooltip || '');

function open(extra = {}) {
  reset();
  const registry = new ApiRegistry(() => undefined);
  const root = folder(PUB + '.' + NAME + '-0.4.7-' + Math.random().toString(36).slice(2), 'a');
  const loader = createCoreLoader({ host: host(), context: ctx(root), statusItem: makeItem(), registry, log: () => undefined }, root, '0.4.7');
  return { registry, loader, root, ...extra };
}

test('s1: three swaps in a row start four cores, stop three, and leave one of each chip', () => {
  const o = open();
  assert.strictEqual(stats.starts, 1);
  for (const label of ['b', 'c', 'd']) {
    const next = folder(PUB + '.' + NAME + '-0.4.8-' + label, label);
    assert.strictEqual(o.loader.load(next, '0.4.8'), null);
  }
  assert.strictEqual(stats.starts, 4);
  assert.strictEqual(stats.disposes, 3);
  assert.strictEqual(stats.loads, 4, 'each swap loads the core code fresh');
  assert.deepStrictEqual(texts(o.registry), ['core d']);
  o.loader.dispose();
  assert.strictEqual(stats.disposes, 4);
  assert.deepStrictEqual(texts(o.registry), []);
  o.registry.dispose();
});

test('s1: the shell registers each command id and each view id once, however many swaps', () => {
  reset();
  const regs = { commands: {}, views: {}, serializers: 0 };
  const w = F.vscode.window, c = F.vscode.commands;
  const keepW = w.registerWebviewViewProvider, keepS = w.registerWebviewPanelSerializer, keepC = c.registerCommand;
  w.registerWebviewViewProvider = (id) => { regs.views[id] = (regs.views[id] || 0) + 1; return { dispose() {} }; };
  w.registerWebviewPanelSerializer = () => { regs.serializers++; return { dispose() {} }; };
  c.registerCommand = (id) => { regs.commands[id] = (regs.commands[id] || 0) + 1; return { dispose() {} }; };
  F.state.settings['update.folder'] = '';
  const root = folder(PUB + '.' + NAME + '-0.4.7-act', 'a');
  const context = { ...ctx(root), extension: { packageJSON: { name: NAME, version: '0.4.7', publisher: PUB } } };
  try {
    const api = activate(context);
    assert.ok(api);
    const commands = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')).contributes.commands.map((x) => x.command);
    assert.deepStrictEqual(Object.keys(regs.commands).sort(), commands.slice().sort());
    for (const k of Object.keys(regs.commands)) assert.strictEqual(regs.commands[k], 1, k);
    assert.deepStrictEqual(Object.values(regs.views), [1, 1]);
    assert.strictEqual(regs.serializers, 1);
    // A swap through the shell's loader adds no registration.
    const before = JSON.stringify(regs);
    for (const sub of context.subscriptions) if (sub && sub.dispose) sub.dispose();
    assert.strictEqual(JSON.stringify(regs), before);
  } finally {
    w.registerWebviewViewProvider = keepW; w.registerWebviewPanelSerializer = keepS; c.registerCommand = keepC;
  }
});

/** A newer build: the vsix in the update folder, and the folder the fake install puts next to the running one. */
function withBuild(o, version, { shell = 'a', fields, install: doInstall = true, label = 'n' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-inplace-vsix-'));
  tmp.push(dir);
  fs.writeFileSync(path.join(dir, `${NAME}-${version}.vsix`), 'x');
  F.state.settings['update.folder'] = dir;
  F.calls.commands.length = 0;
  F.vscode.commands.executeCommand = async (c) => {
    F.calls.commands.push(c);
    if (c === 'workbench.extensions.installExtension' && doInstall) {
      // Mixed case on purpose: VS Code folder names keep the publisher's case, the check must not.
      folder(PUB.toUpperCase().slice(0, 1) + PUB.slice(1) + '.' + NAME + '-' + version, label, shell, fields);
    }
  };
  const timers = [];
  const notes = [];
  const upd = startUpdates({
    registry: o.registry, packageJSON: { name: NAME, version: '0.4.7', publisher: PUB }, log: () => undefined, loader: o.loader,
    setInterval: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearInterval: (t) => { t.cleared = true; },
    setTimeout: (fn, ms) => { const t = { fn, ms, cleared: false }; notes.push(t); return t; },
    clearTimeout: (t) => { t.cleared = true; },
    sleep: async () => undefined
  });
  const finish = () => { upd.dispose(); o.loader.dispose(); o.registry.dispose(); };
  return { dir, timers, notes, upd, finish };
}
const reloads = () => F.calls.commands.filter((c) => c === 'workbench.action.reloadWindow' || c === 'workbench.action.restartExtensionHost');

test('s2: an update with an identical shell swaps in place, with no reload, and the chip goes away', async () => {
  const o = open();
  const b = withBuild(o, '0.4.8');
  assert.ok(texts(o.registry).includes('Update to 0.4.8'));
  o.registry.clickChip('update');
  assert.ok(texts(o.registry).includes('Updating to 0.4.8...'), JSON.stringify(texts(o.registry)));
  await wait(30);
  assert.deepStrictEqual(F.calls.commands, ['workbench.extensions.installExtension']);
  assert.deepStrictEqual(reloads(), []);
  assert.strictEqual(o.loader.version(), '0.4.8');
  assert.strictEqual(stats.starts, 2);
  assert.ok(tips(o.registry).some((t) => t.startsWith('Updated to 0.4.8.') && !t.includes('Some changes')), JSON.stringify(tips(o.registry)));
  assert.ok(!texts(o.registry).some((t) => t.startsWith('Update to')), 'no second Update chip');
  // The note is short-lived: the 30 s timer clears it.
  assert.strictEqual(b.notes.length, 1);
  assert.strictEqual(b.notes[0].ms, 30000);
  b.notes[0].fn();
  assert.ok(!texts(o.registry).some((t) => t.startsWith('Updated')));
  b.finish();
});

test('s3: an update with a changed shell file still swaps the core and says so', async () => {
  const o = open();
  const b = withBuild(o, '0.4.8', { shell: 'changed' });
  assert.strictEqual(shellChanged(o.root, path.join(parent, 'Thapliyalatul19.' + NAME + '-0.4.8')), false, 'not installed yet');
  o.registry.clickChip('update');
  await wait(30);
  assert.deepStrictEqual(reloads(), []);
  assert.strictEqual(o.loader.version(), '0.4.8');
  assert.strictEqual(stats.starts, 2);
  assert.ok(tips(o.registry).some((t) => t.includes('Updated to 0.4.8. Some changes start the next time VS Code opens.')), JSON.stringify(tips(o.registry)));
  b.finish();
});

test('s3: a changed contributes field counts as a changed shell', async () => {
  const o = open();
  const b = withBuild(o, '0.4.8', { fields: { contributes: { commands: [{ command: 'x' }] } } });
  o.registry.clickChip('update');
  await wait(30);
  assert.ok(tips(o.registry).some((t) => t.includes('Some changes start the next time VS Code opens.')));
  b.finish();
});

test('s4: the installed folder is missing: no swap, no reload, the text says the next start', async () => {
  const o = open();
  const b = withBuild(o, '0.4.9', { install: false });
  o.registry.clickChip('update');
  await wait(30);
  assert.deepStrictEqual(reloads(), []);
  assert.strictEqual(o.loader.version(), '0.4.7');
  assert.strictEqual(stats.starts, 1);
  assert.ok(tips(o.registry).some((t) => t.includes('Version 0.4.9 is installed and starts the next time VS Code opens.')), JSON.stringify(tips(o.registry)));
  b.finish();
});

test('s5: a new core that throws in start leaves the old core running, with a failure text and no throw', async () => {
  const o = open();
  const b = withBuild(o, '0.4.10', { label: 'bad' });
  stats.throwOn = 'bad';
  o.registry.clickChip('update');
  await wait(30);
  assert.deepStrictEqual(reloads(), []);
  assert.strictEqual(o.loader.version(), '0.4.7');
  assert.ok(o.loader.current(), 'a core is running');
  assert.deepStrictEqual(texts(o.registry).filter((t) => t.startsWith('core')), ['core a']);
  assert.ok(tips(o.registry).some((t) => t.includes('Update to 0.4.10 failed to start: bad core bad. The old version keeps running.')), JSON.stringify(tips(o.registry)));
  b.finish();
});

test('s6: an add-on chip registered through the API survives three swaps', () => {
  const o = open();
  const api = o.registry.api();
  api.registerChip({ id: 'addon', priority: 5, render: () => ({ text: 'add-on' }) });
  for (const label of ['b', 'c', 'd']) o.loader.load(folder(PUB + '.' + NAME + '-0.4.8-s6' + label, label), '0.4.8');
  assert.deepStrictEqual(texts(o.registry).sort(), ['add-on', 'core d']);
  o.loader.dispose();
  o.registry.dispose();
});

test('s7: no shipped source or built file names a window reload or an extension host restart', () => {
  const root = path.join(__dirname, '..');
  const bad = ['reload' + 'Window', 'restart' + 'ExtensionHost'];
  const hits = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else { const t = fs.readFileSync(p, 'latin1'); for (const w of bad) if (t.includes(w)) hits.push(path.relative(root, p) + ': ' + w); }
    }
  };
  walk(path.join(root, 'out'));
  walk(path.join(root, 'src'));
  for (const f of ['package.json', 'README.md']) { const t = fs.readFileSync(path.join(root, f), 'latin1'); for (const w of bad) if (t.includes(w)) hits.push(f + ': ' + w); }
  assert.deepStrictEqual(hits, []);
});
