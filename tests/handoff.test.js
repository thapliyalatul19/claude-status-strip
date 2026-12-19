// 0.4.20: a newer build installed by the editor starts in place from the "Update to x.y.z" chip, and the old core hands
// every call to it; a build that fails to start leaves a fresh copy of the old one running and is not offered again.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const { install, makeItem, makeView, wait } = require('./fakeVscode');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-handoff-'));
process.env.USERPROFILE = home;
process.env.HOME = home;
install();
const { start } = require('../out/core.js');
const { ApiRegistry } = require('../out/api.js');

const exts = path.join(home, 'exts');
const ID = 'pub.claude-status-strip';
const running = path.join(exts, ID + '-0.0.1');
fs.mkdirSync(running, { recursive: true });

function newBuild(version, coreSource) {
  const dir = path.join(exts, ID + '-' + version);
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version }));
  fs.writeFileSync(path.join(dir, 'out', 'core.js'), coreSource);
  return dir;
}

const memento = () => { const m = new Map(); return { get: (k, d) => (m.has(k) ? m.get(k) : d), update: async (k, v) => { m.set(k, v); } }; };
function context() {
  return { globalState: memento(), workspaceState: memento(), subscriptions: [], extension: { id: ID, extensionPath: running }, extensionPath: running, asAbsolutePath: (r) => path.join(running, r) };
}
const opened = [];
after(() => { for (const c of opened) { try { c.dispose(); } catch { /* done */ } } });

test('the chip appears, a click starts the new core in place, and calls go to it', async () => {
  const dir = newBuild('9.9.1', `
    exports.start = (host, ctx, item, registry, log) => {
      global.__newCore = { root: ctx.extensionPath, abs: ctx.asAbsolutePath('bin'), calls: [], disposed: false, hasState: typeof ctx.globalState.get === 'function' };
      return { dispose() { global.__newCore.disposed = true; }, viewAdded() { global.__newCore.calls.push('view'); }, panelAdded() { global.__newCore.calls.push('panel'); },
        onMessage(m) { global.__newCore.calls.push('msg:' + m.cmd); }, command(id) { global.__newCore.calls.push('cmd:' + id); } };
    };`);
  const registry = new ApiRegistry();
  const core = start({ views: new Set([makeView().view]), panel: undefined }, context(), makeItem(), registry);
  opened.push(core);
  const chip = registry.renderChips(Date.now()).find((c) => c.id === 'update-installed');
  assert.ok(chip, 'the chip is shown');
  assert.strictEqual(chip.views[0].text, 'Update to 9.9.1');
  registry.clickChip('update-installed');
  await wait(20);
  assert.ok(global.__newCore, 'the new core started');
  assert.strictEqual(global.__newCore.root, dir);
  assert.strictEqual(global.__newCore.abs, path.join(dir, 'bin'));
  assert.strictEqual(global.__newCore.hasState, true, 'saved state is handed over');
  assert.ok(!registry.renderChips(Date.now()).some((c) => c.id === 'update-installed'), 'the old core removed its own chips');
  core.onMessage({ cmd: 'menu' });
  core.command('claudeStatusStrip.menu');
  core.viewAdded(makeView().view);
  assert.deepStrictEqual(global.__newCore.calls, ['msg:menu', 'cmd:claudeStatusStrip.menu', 'view']);
  core.dispose();
  assert.strictEqual(global.__newCore.disposed, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a new core that throws: the old one starts again and the build is not offered again', async () => {
  newBuild('9.9.2', 'exports.start = () => { throw new Error("boom"); };');
  const registry = new ApiRegistry();
  const lines = [];
  const core = start({ views: new Set(), panel: undefined }, context(), makeItem(), registry, (l) => lines.push(l));
  opened.push(core);
  assert.ok(registry.renderChips(Date.now()).some((c) => c.id === 'update-installed'));
  registry.clickChip('update-installed');
  await wait(20);
  assert.ok(lines.some((l) => /update 9\.9\.2 failed to start/.test(l)), 'the failure is logged');
  assert.ok(!registry.renderChips(Date.now()).some((c) => c.id === 'update-installed'), 'not offered again in this window');
  assert.doesNotThrow(() => core.onMessage({ cmd: 'nonsense' }), 'calls still have a core to go to');
});
