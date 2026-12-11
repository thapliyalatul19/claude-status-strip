// The shared update module and the Update chip wiring. Run: npm test (or node --test tests/updateCheck.test.js after npm run compile).
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const { install, makeItem, makeView, wait } = require('./fakeVscode');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-upd-'));
process.env.USERPROFILE = home;
process.env.HOME = home;
fs.mkdirSync(path.join(home, '.claude-status-strip'));
const tmp = [home];
const NAME = 'claude-status-strip';
const folderWith = (...names) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-upd-f-'));
  tmp.push(d);
  for (const n of names) fs.writeFileSync(path.join(d, n), 'x');
  return d;
};
after(() => { for (const d of tmp) fs.rmSync(d, { recursive: true, force: true }); });

const F = install();
const { createUpdateCheck } = require('../out/shared/update-check.js');
const { start } = require('../out/core.js');
const { ApiRegistry } = require('../out/api.js');
const { startUpdates } = require('../out/extension.js');
const make = (folder, over = {}) => {
  const calls = [];
  const u = createUpdateCheck({
    name: NAME, currentVersion: '0.4.6', folder, allowPrerelease: false, log: () => undefined,
    install: async (f) => { calls.push('install:' + path.basename(f)); },
    reload: async () => { calls.push('reload'); }, ...over
  });
  return { u, calls };
};

test('no folder, empty or missing folder gives null', () => {
  assert.strictEqual(make(undefined).u.scan(), null);
  assert.strictEqual(make('').u.scan(), null);
  assert.strictEqual(make(path.join(os.tmpdir(), 'strip-upd-nope-' + Date.now())).u.scan(), null);
  assert.strictEqual(make(folderWith()).u.scan(), null);
});

test('only the exact name counts: three decoys are ignored', () => {
  const d = folderWith(`${NAME}-old-0.9.0.vsix`, 'other-1.0.0.vsix', `${NAME}-0.9.0.txt`, `${NAME}-0.5.0.vsix`);
  const r = make(d).u.scan();
  assert.strictEqual(r.version, '0.5.0');
  assert.strictEqual(path.basename(r.file), `${NAME}-0.5.0.vsix`);
});

test('higher, lower and equal versions; the highest wins', () => {
  const d = folderWith(`${NAME}-0.4.5.vsix`, `${NAME}-0.4.6.vsix`, `${NAME}-0.4.7.vsix`, `${NAME}-0.10.0.vsix`, `${NAME}-0.9.0.vsix`);
  assert.strictEqual(make(d).u.scan().version, '0.10.0');
  assert.strictEqual(make(folderWith(`${NAME}-0.4.6.vsix`, `${NAME}-0.4.5.vsix`)).u.scan(), null);
});

test('pre-release builds are skipped unless allowed', () => {
  const d = folderWith(`${NAME}-0.5.0-beta.1.vsix`);
  assert.strictEqual(make(d).u.scan(), null);
  assert.strictEqual(make(d, { allowPrerelease: true }).u.scan().version, '0.5.0-beta.1');
  const both = folderWith(`${NAME}-0.5.0-beta.1.vsix`, `${NAME}-0.5.0.vsix`);
  assert.strictEqual(make(both, { allowPrerelease: true }).u.scan().version, '0.5.0');
});

test('apply installs then reloads; with nothing newer it says so', async () => {
  const { u, calls } = make(folderWith(`${NAME}-0.4.7.vsix`));
  const r = await u.apply();
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(calls, [`install:${NAME}-0.4.7.vsix`, 'reload']);
  const none = await make(folderWith()).u.apply();
  assert.deepStrictEqual(none, { ok: false, message: 'No newer build.' });
});

test('a throw in install means no reload', async () => {
  const { u, calls } = make(folderWith(`${NAME}-0.4.7.vsix`), { install: async () => { throw new Error('boom'); } });
  const r = await u.apply();
  assert.deepStrictEqual(r, { ok: false, message: 'boom' });
  assert.deepStrictEqual(calls, []);
});

test('a second apply while one runs returns the running promise: one install', async () => {
  let n = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const { u } = make(folderWith(`${NAME}-0.4.7.vsix`), { install: async () => { n++; await gate; } });
  const a = u.apply();
  const b = u.apply();
  assert.strictEqual(a, b);
  release();
  await a;
  assert.strictEqual(n, 1);
});

test('the sha256 file matches the module bytes (line ends ignored)', () => {
  const dir = path.join(__dirname, '..', 'src', 'shared');
  const text = fs.readFileSync(path.join(dir, 'update-check.js'), 'utf8').replace(/\r\n/g, '\n');
  const want = fs.readFileSync(path.join(dir, 'update-check.sha256'), 'utf8').trim();
  assert.strictEqual(crypto.createHash('sha256').update(text).digest('hex'), want);
  assert.match(want, /^[0-9a-f]{64}$/);
  assert.ok(!/require\(['"]vscode['"]\)/.test(text));
});

// ---- the chip, with the fake vscode ----
const iso = (min) => new Date(Date.now() + min * 60000).toISOString();
fs.writeFileSync(path.join(home, '.claude-status-strip', 'usage.json'), JSON.stringify({
  fiveHourPct: 40, fiveHourResetsAt: iso(120), weeklyPct: 20, weeklyResetsAt: iso(6000), writtenAt: iso(-1) }));

function open(settings) {
  const f = F;
  f.state.settings = { contextChipEnabled: false, statusBarEnabled: true, ...settings };
  f.calls.commands.length = 0;
  f.calls.args.length = 0;
  const timers = [];
  const registry = new ApiRegistry(() => undefined);
  const v = makeView();
  const core = start({ views: new Set([v.view]), panel: undefined }, { globalState: { get: (_k, d) => d, update: async () => {} } }, makeItem(), registry);
  const warned = [];
  f.vscode.window.showWarningMessage = (m) => { warned.push(m); };
  f.vscode.Uri.file = (p) => ({ fsPath: p });
  const upd = startUpdates({
    registry, packageJSON: { name: NAME, version: '0.4.6' }, log: () => undefined,
    setInterval: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearInterval: (t) => { t.cleared = true; }
  });
  return { f, v, timers, warned, upd, core, registry, chipTexts: () => (v.last()?.addons || []).map((a) => a.views[0] && a.views[0].text) };
}

test('folder empty: no chip and no timer', () => {
  const o = open({ 'update.folder': '' });
  assert.deepStrictEqual(o.chipTexts().filter(Boolean), []);
  assert.strictEqual(o.timers.filter((t) => !t.cleared).length, 0);
  o.upd.dispose(); o.core.dispose(); o.registry.dispose();
});

test('newer build: chip text, click installs then reloads, timer cleared on dispose', async () => {
  const d = folderWith(`${NAME}-0.4.7.vsix`);
  const o = open({ 'update.folder': d });
  assert.ok(o.chipTexts().includes('Update to 0.4.7'), JSON.stringify(o.chipTexts()));
  assert.strictEqual(o.timers.filter((t) => !t.cleared).length, 1);
  assert.strictEqual(o.timers[0].ms, 60000);
  o.registry.clickChip('update');
  await wait(20);
  const cmds = o.f.calls.commands;
  assert.deepStrictEqual(cmds.slice(-2), ['workbench.extensions.installExtension', 'workbench.action.reloadWindow']);
  assert.deepStrictEqual(o.f.calls.args.slice(-2)[0][0].fsPath, path.join(d, `${NAME}-0.4.7.vsix`));
  // the build is gone: the next scan drops the chip
  fs.rmSync(path.join(d, `${NAME}-0.4.7.vsix`));
  o.timers[0].fn();
  assert.ok(!o.chipTexts().includes('Update to 0.4.7'));
  o.upd.dispose();
  assert.strictEqual(o.timers.filter((t) => !t.cleared).length, 0);
  o.core.dispose(); o.registry.dispose();
});

test('install rejects: warning shown, no reload', async () => {
  const d = folderWith(`${NAME}-0.4.7.vsix`);
  const o = open({ 'update.folder': d });
  const exec = o.f.vscode.commands.executeCommand;
  o.f.vscode.commands.executeCommand = async (c, ...a) => { o.f.calls.commands.push(c); if (c === 'workbench.extensions.installExtension') throw new Error('nope'); };
  o.registry.clickChip('update');
  await wait(20);
  assert.deepStrictEqual(o.warned, ['nope']);
  assert.ok(!o.f.calls.commands.includes('workbench.action.reloadWindow'));
  o.f.vscode.commands.executeCommand = exec;
  o.upd.dispose(); o.core.dispose(); o.registry.dispose();
});

test('the folder setting changing starts and stops the check', () => {
  const o = open({ 'update.folder': '' });
  const d = folderWith(`${NAME}-0.4.8.vsix`);
  o.f.state.settings['update.folder'] = d;
  o.f.state.cfgChanged();
  assert.ok(o.chipTexts().includes('Update to 0.4.8'));
  assert.strictEqual(o.timers.filter((t) => !t.cleared).length, 1);
  o.f.state.settings['update.folder'] = '';
  o.f.state.cfgChanged();
  assert.ok(!o.chipTexts().includes('Update to 0.4.8'));
  assert.strictEqual(o.timers.filter((t) => !t.cleared).length, 0);
  o.upd.dispose(); o.core.dispose(); o.registry.dispose();
});
