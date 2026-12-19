// 0.4.25: every list the strip opens keeps open when focus leaves it. A click in the strip's webview is followed by the strip's own
// shrink, which moves editor focus; a list without ignoreFocusOut then closes at once ("flashes and closes").
// Synthetic servers only. Run: npm test (or node --test tests/pickerFocus.test.js after npm run compile).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, mock, after } = require('node:test');
const { install, makeItem, makeView } = require('./fakeVscode');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-pick-'));
process.env.USERPROFILE = home;
process.env.HOME = home;
fs.mkdirSync(path.join(home, '.claude-status-strip'));
// Project-scope servers in a workspace folder, so no file of the user's own is imitated.
const folder = path.join(home, 'work');
fs.mkdirSync(folder);
fs.writeFileSync(path.join(folder, '.mcp.json'), JSON.stringify({ mcpServers: { 'used-one': { command: 'x' }, 'old-one': { command: 'y' } } }));
const proj = path.join(home, '.claude', 'projects', 'p');
fs.mkdirSync(proj, { recursive: true });
fs.writeFileSync(path.join(proj, 's.jsonl'), JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_use', id: 't', name: 'mcp__used-one__find', input: {} }] } }) + '\n');

const fake = install({ mcpMeasure: 'manual' });
fake.vscode.workspace.workspaceFolders = [{ uri: { fsPath: folder } }];
const { start } = require('../out/core.js');
const { ApiRegistry } = require('../out/api.js');

const opened = [];
after(() => { for (const o of opened) o.close(); });
function open() {
  const registry = new ApiRegistry(() => {}, undefined);
  const v = makeView();
  const core = start({ views: new Set([v.view]), panel: undefined }, { globalState: { get: (_k, d) => d, update: async () => {} } }, makeItem(), registry);
  const o = { registry, core, close: () => { core.dispose(); registry.dispose(); } };
  opened.push(o);
  return o;
}

test('the menu list is opened with ignoreFocusOut', async () => {
  const s = open();
  const before = fake.calls.picks.length;
  await s.core.command('claudeStatusStrip.menu');
  assert.strictEqual(fake.calls.picks.length, before + 1);
  assert.strictEqual(fake.calls.picks[before].opts.ignoreFocusOut, true);
});

test('the MCP chip list is opened with ignoreFocusOut', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const s = open();
  mock.timers.tick(20000); // the first MCP scan
  mock.timers.reset();
  const before = fake.calls.picks.length;
  const deadline = Date.now() + 8000;
  while (fake.calls.picks.length === before && Date.now() < deadline) {
    s.registry.clickChip('mcp');
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.ok(fake.calls.picks.length > before, 'the MCP list opened');
  const p = fake.calls.picks[before];
  assert.ok(p.items.some((i) => /old-one/.test(i.label)), 'it is the MCP list');
  assert.strictEqual(p.opts.ignoreFocusOut, true);
});
