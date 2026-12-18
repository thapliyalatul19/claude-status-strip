// Automatic set-up at the core level (0.4.17): when it may run, when it must not, Undo, and the once-per-profile key.
// Home is a temp folder, so the real ~/.claude/settings.json is never touched. Run: npm test.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-autosetup-'));
process.env.USERPROFILE = home;
process.env.HOME = home;
const { install, makeItem, makeView, wait } = require('./fakeVscode');
const fake = install();
const messages = [];
let pick;   // what the person clicks on the notice: 'OK', 'Undo' or undefined
fake.vscode.window.showInformationMessage = (text, ...buttons) => { messages.push({ text, buttons }); return Promise.resolve(pick); };
const { start } = require('../out/core.js');
const { isInstalledExtensionPath, BACKUP_SUFFIX } = require('../out/setup.js');

const claudeDir = path.join(home, '.claude');
const settings = path.join(claudeDir, 'settings.json');
const repo = path.join(__dirname, '..');
const extRoot = path.join(home, 'editor', 'extensions');
const INSTALLED = path.join(extRoot, 'thapliyalatul19.claude-status-strip-0.4.17');
const DEV = path.join(home, 'src', 'strip-cursor');
const ORIGINAL = '{\r\n\t"model": "x",\r\n\t"env": { "A": "1" }\r\n}';
const WAIT = 3300;   // the set-up runs 2.5 s after start
const opened = [];
after(() => { for (const c of opened) try { c.dispose(); } catch { /* gone */ } fs.rmSync(home, { recursive: true, force: true }); });

function fresh(content) {
  fs.rmSync(claudeDir, { recursive: true, force: true });
  fs.mkdirSync(claudeDir, { recursive: true });
  if (content !== null) fs.writeFileSync(settings, content);
  messages.length = 0;
  pick = 'OK';
}
/** Start the real core. `extensionPath` undefined = the fake host of every other test (no `extension` at all). */
function run({ extensionPath, autoSetup, store = new Map() }) {
  fake.state.settings = { contextChipEnabled: false, statusBarEnabled: true, autoOpen: 'off', ...(autoSetup === undefined ? {} : { autoSetup }) };
  const globalState = { get: (k, d) => (store.has(k) ? store.get(k) : d), update: async (k, v) => { store.set(k, v); } };
  const context = { globalState, workspaceState: globalState, subscriptions: [], asAbsolutePath: (r) => path.join(repo, r) };
  if (extensionPath !== undefined) context.extension = { extensionPath, packageJSON: { version: '0.4.17' } };
  const host = { views: new Set([makeView().view]), panel: undefined, attachPanel() {} };
  const core = start(host, context, makeItem());
  opened.push(core);
  return { core, store };
}
const files = () => fs.readdirSync(claudeDir).sort();

test('the install-path check: the editor extensions folder yes; a dev folder, a copy and nothing no', () => {
  assert.strictEqual(isInstalledExtensionPath(INSTALLED), true);
  assert.strictEqual(isInstalledExtensionPath(path.join(extRoot, 'thapliyalatul19.claude-status-strip-0.4.17-universal')), true);
  for (const bad of [undefined, null, '', 42, DEV, repo, path.join(home, 'update', 'thapliyalatul19.claude-status-strip-0.4.17'), path.join(extRoot, 'thapliyalatul19.chat-ribbon-0.3.15'), path.join(extRoot, 'thapliyalatul19.claude-status-strip')]) {
    assert.strictEqual(isInstalledExtensionPath(bad), false, String(bad));
  }
});

test('the fake host (no extension object), as in every other test: the settings file is never touched', async () => {
  fresh(ORIGINAL);
  const { core, store } = run({ extensionPath: undefined });
  await wait(WAIT);
  core.dispose();
  assert.strictEqual(fs.readFileSync(settings, 'utf8'), ORIGINAL);
  assert.deepStrictEqual(files(), ['settings.json']);
  assert.strictEqual(messages.length, 0);
  assert.strictEqual(store.size, 0);
});

test('a development folder: nothing is written, and the key is not used up', async () => {
  fresh(ORIGINAL);
  const { core, store } = run({ extensionPath: DEV });
  await wait(WAIT);
  core.dispose();
  assert.strictEqual(fs.readFileSync(settings, 'utf8'), ORIGINAL);
  assert.deepStrictEqual(files(), ['settings.json']);
  assert.strictEqual(store.size, 0);
});

test('installed, but claudeStatusStrip.autoSetup is off: nothing is written and no notice', async () => {
  fresh(ORIGINAL);
  const { core, store } = run({ extensionPath: INSTALLED, autoSetup: false });
  await wait(WAIT);
  core.dispose();
  assert.strictEqual(fs.readFileSync(settings, 'utf8'), ORIGINAL);
  assert.deepStrictEqual(files(), ['settings.json']);
  assert.strictEqual(messages.length, 0);
  assert.strictEqual(store.size, 0);
});

test('installed, default on: the entry is added, the notice offers OK and Undo, Undo restores the exact bytes, a second start does nothing', async () => {
  fresh(ORIGINAL);
  pick = 'Undo';
  const first = run({ extensionPath: INSTALLED });
  await wait(WAIT);
  first.core.dispose();
  // the entry went in, with a backup beside the file
  assert.deepStrictEqual(files(), ['settings.json', 'settings.json' + BACKUP_SUFFIX].sort());
  assert.strictEqual(messages[0].buttons.join(','), 'OK,Undo');
  assert.match(messages[0].text, /added its status line/);
  assert.strictEqual(first.store.get('claudeStatusStrip.autoSetup.v1'), 'added');
  // Undo was clicked: the file is back, byte for byte
  await wait(200);
  assert.strictEqual(fs.readFileSync(settings, 'utf8'), ORIGINAL);
  assert.match(messages[messages.length - 1].text, /back as they were/);
  // a second start in the same profile does nothing, even though the entry is gone
  const before = messages.length;
  const second = run({ extensionPath: INSTALLED, store: first.store });
  await wait(WAIT);
  second.core.dispose();
  assert.strictEqual(fs.readFileSync(settings, 'utf8'), ORIGINAL);
  assert.strictEqual(messages.length, before);
  assert.ok(!JSON.stringify(JSON.parse(fs.readFileSync(settings, 'utf8'))).includes('statusLine'));
});

test('installed, OK clicked: the entry stays; and when the settings file did not exist, Undo removes the file it made', async () => {
  fresh(ORIGINAL);
  pick = 'OK';
  const a = run({ extensionPath: INSTALLED });
  await wait(WAIT);
  a.core.dispose();
  const j = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.deepStrictEqual(Object.keys(j), ['model', 'env', 'statusLine']);
  assert.match(j.statusLine.command, /status-strip-statusline\.js"$/);

  fresh(null);
  pick = 'Undo';
  const b = run({ extensionPath: INSTALLED });
  await wait(WAIT + 300);
  b.core.dispose();
  assert.ok(!fs.existsSync(settings), 'the file the set-up created is removed by Undo');
  assert.deepStrictEqual(files(), []);
});
