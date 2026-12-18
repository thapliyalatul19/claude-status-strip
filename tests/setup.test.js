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

t('only setup.ts knows the Claude settings file (0.4.17: the automatic set-up lives there and nowhere else)', () => {
  const src = path.join(__dirname, '..', 'src');
  const files = fs.readdirSync(src, { recursive: true }).map(String).filter((n) => /\.(ts|js)$/.test(n));
  assert.ok(files.some((n) => /update-check\.js$/.test(n)), 'the shared module is scanned too');
  for (const f of files) {
    const text = fs.readFileSync(path.join(src, f), 'utf8');
    assert.doesNotMatch(text, /writeFile\w*\([^)]*settings\.json/);
    // Outside setup.ts the name may appear only in a read (windowChat.ts reads the model value); no other file may write it.
    if (!/(^|[\\/])setup\.ts$/.test(f)) for (const line of text.split('\n')) if (/['"`]settings\.json['"`]/.test(line)) assert.match(line, /readCapped\(/, f + ' must only read the Claude settings file: ' + line.trim());
  }
});

// ---- automatic set-up (0.4.17) ------------------------------------------------------------------------------------
const { autoInstallStatusLine, undoAutoInstall, BACKUP_SUFFIX } = require('../out/setup.js');
const setupSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'setup.ts'), 'utf8');
const SCRIPT = 'C:\\Users\\someone\\.claude-status-strip\\' + SCRIPT_NAME;
const OURS = 'node "C:/Users/someone/.claude-status-strip/' + SCRIPT_NAME + '"';
let caseNo = 0;
const mk = (content) => {
  const d = path.join(dir, 'auto' + (++caseNo), '.claude');
  fs.mkdirSync(d, { recursive: true });
  const f = path.join(d, 'settings.json');
  if (content !== null) fs.writeFileSync(f, content);
  return f;
};
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

t('auto: no status line -> ours is added, every other key and its order stay, one backup is written', () => {
  const before = '{\n  "model": "x",\n  "hooks": { "Stop": [] },\n  "env": { "A": "1" }\n}\n';
  const f = mk(before);
  const r = autoInstallStatusLine(SCRIPT, f);
  assert.strictEqual(r.action, 'added');
  const j = read(f);
  assert.deepStrictEqual(Object.keys(j), ['model', 'hooks', 'env', 'statusLine']);
  assert.deepStrictEqual(j.statusLine, { type: 'command', command: OURS });
  assert.deepStrictEqual(j.hooks, { Stop: [] });
  assert.strictEqual(fs.readFileSync(f + BACKUP_SUFFIX, 'utf8'), before);
});

t('auto: your own status line is kept and runs through --then', () => {
  const f = mk(JSON.stringify({ statusLine: { type: 'command', command: 'bash ~/mine.sh', padding: 0 }, model: 'x' }));
  const r = autoInstallStatusLine(SCRIPT, f);
  assert.strictEqual(r.action, 'wrapped');
  const j = read(f);
  assert.strictEqual(j.statusLine.command, OURS + ' --then "bash ~/mine.sh"');
  assert.strictEqual(j.statusLine.padding, 0, 'your other status line fields stay');
  assert.deepStrictEqual(Object.keys(j), ['statusLine', 'model']);
});

t('auto: ours already there -> nothing is written, no backup', () => {
  const text = JSON.stringify({ statusLine: { type: 'command', command: OURS + ' --then "x"' } });
  const f = mk(text);
  assert.strictEqual(autoInstallStatusLine(SCRIPT, f).action, 'already');
  assert.strictEqual(fs.readFileSync(f, 'utf8'), text);
  assert.ok(!fs.existsSync(f + BACKUP_SUFFIX));
});

t('auto: a second run after "added" changes nothing', () => {
  const f = mk('{}');
  assert.strictEqual(autoInstallStatusLine(SCRIPT, f).action, 'added');
  const after = fs.readFileSync(f, 'utf8');
  assert.strictEqual(autoInstallStatusLine(SCRIPT, f).action, 'already');
  assert.strictEqual(fs.readFileSync(f, 'utf8'), after);
});

for (const [name, content] of [
  ['a file that is not plain JSON (a comment)', '{\n  // mine\n  "model": "x"\n}'],
  ['a file that holds a list', '[1, 2]'],
  ['a status line whose command holds a double quote', JSON.stringify({ statusLine: { type: 'command', command: 'sh -c "echo hi"' } })],
  ['a status line of another kind', JSON.stringify({ statusLine: 'mine' })]
]) {
  t('auto: ' + name + ' is left exactly as it was (skipped, with a reason)', () => {
    const f = mk(content);
    const r = autoInstallStatusLine(SCRIPT, f);
    assert.strictEqual(r.action, 'skipped');
    assert.ok(r.reason && r.reason.length > 10);
    assert.strictEqual(fs.readFileSync(f, 'utf8'), content);
    assert.ok(!fs.existsSync(f + BACKUP_SUFFIX));
  });
}

t('auto: no settings file but the Claude folder exists -> the file is created with only our entry', () => {
  const f = mk(null);
  assert.strictEqual(autoInstallStatusLine(SCRIPT, f).action, 'added');
  assert.deepStrictEqual(read(f), { statusLine: { type: 'command', command: OURS } });
});

t('auto: no Claude folder at all -> nothing is created', () => {
  const f = path.join(dir, 'nowhere', '.claude', 'settings.json');
  assert.strictEqual(autoInstallStatusLine(SCRIPT, f).action, 'skipped');
  assert.ok(!fs.existsSync(path.dirname(f)));
});

t('auto: a script path with an unsafe character is refused', () => {
  const f = mk('{}');
  assert.strictEqual(autoInstallStatusLine('C:\\a$b\\' + SCRIPT_NAME, f).action, 'skipped');
  assert.strictEqual(fs.readFileSync(f, 'utf8'), '{}');
});

t('auto: Undo puts the file back byte for byte', () => {
  const before = '{\n\t"model": "x"\n}';
  const f = mk(before);
  assert.strictEqual(autoInstallStatusLine(SCRIPT, f).action, 'added');
  assert.strictEqual(undoAutoInstall(f), true);
  assert.strictEqual(fs.readFileSync(f, 'utf8'), before);
  assert.strictEqual(undoAutoInstall(path.join(dir, 'none', 'settings.json')), false);
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`setup: ${n}/${n} passed`);
