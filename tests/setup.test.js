// "Set up status line" helpers. Run: npm test (or node tests/setup.test.js after npm run compile).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { statusLineSnippet, installScript, SCRIPT_NAME } = require('../out/setup.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'css-setup-'));
let n = 0;
const t = (name, f) => { try { f(); n++; } catch (e) { e.message = name + ': ' + e.message; throw e; } };

t('the snippet is valid JSON with a command-type statusLine and forward slashes', () => {
  const j = JSON.parse(statusLineSnippet('D:\\tools\\.claude-status-strip\\' + SCRIPT_NAME));
  assert.strictEqual(j.statusLine.type, 'command');
  assert.strictEqual(j.statusLine.command, 'node "D:/tools/.claude-status-strip/status-strip-statusline.js"');
  assert.deepStrictEqual(Object.keys(j), ['statusLine']);
});

t('installScript copies only to the target and never creates a settings file', () => {
  const shipped = path.join(__dirname, '..', 'bin', SCRIPT_NAME);
  const target = path.join(dir, 'home', '.claude-status-strip', SCRIPT_NAME);
  assert.strictEqual(installScript(shipped, target), target);
  assert.strictEqual(fs.readFileSync(target, 'utf8'), fs.readFileSync(shipped, 'utf8'));
  assert.ok(!fs.existsSync(path.join(dir, 'home', '.claude')));
});

t('the extension source never writes settings.json', () => {
  const src = path.join(__dirname, '..', 'src');
  const files = fs.readdirSync(src, { recursive: true }).map(String).filter((n) => /\.(ts|js)$/.test(n));
  assert.ok(files.some((n) => /update-check\.js$/.test(n)), 'the shared module is scanned too');
  for (const f of files) {
    const text = fs.readFileSync(path.join(src, f), 'utf8');
    assert.doesNotMatch(text, /writeFile\w*\([^)]*settings\.json/);
  }
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`setup: ${n}/${n} passed`);
