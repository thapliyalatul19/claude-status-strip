// Package B (no direct mode): the file-safety items S1, S2, S4, S6 of the second review, as behaviour tests with synthetic data only.
// Symlink cases use a directory junction on Windows (file symlinks need a privilege); a case that cannot be built here says so and is skipped.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'css-s8-'));
let n = 0, skipped = 0;
const tests = [];
const t = (name, f) => tests.push([name, f]);
const load = (m) => { try { return require('../out/' + m + '.js'); } catch (e) { return { __missing: m + ': ' + e.message.split('\n')[0] }; } };
const need = (mod, ...names) => { if (mod.__missing) assert.fail('module missing: ' + mod.__missing); for (const k of names) assert.ok(mod[k] !== undefined, 'missing export ' + k); };
function link(target, at, kind) {
  try { fs.symlinkSync(target, at, kind); return true; } catch (e) { return false; }
}
t('S1 a transcript outside the Claude Code projects folder is not read', () => {
  const c = load('context');
  const root = fs.mkdtempSync(path.join(tmp, 'proj-')); const other = fs.mkdtempSync(path.join(tmp, 'other-'));
  const line = JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 12345 } } }) + '\n';
  fs.writeFileSync(path.join(other, 's.jsonl'), line); fs.writeFileSync(path.join(root, 'ok.jsonl'), line);
  assert.deepStrictEqual(c.readTurns(path.join(root, 'ok.jsonl'), root).map((x) => x.tokens), [12345]);
  assert.deepStrictEqual(c.readTurns(path.join(other, 's.jsonl'), root), [], 'outside the root');
  assert.deepStrictEqual(c.readTurns(path.join(root, '..', path.basename(other), 's.jsonl'), root), [], 'dot-dot path');
  if (link(other, path.join(root, 'jn'), 'junction')) assert.deepStrictEqual(c.readTurns(path.join(root, 'jn', 's.jsonl'), root), [], 'a junction out of the root must not be followed');
  else skipped++;
});

t('S2 UNC and network-style paths are refused before any file call, and a directory named x.jsonl is not read', () => {
  const c = load('context'); const sio = load('safeio'); need(sio, 'isRemotePath');
  for (const p of ['\\\\server.example\\share\\x.jsonl', '//server.example/share/x.jsonl', '\\\\?\\UNC\\h\\s\\x.jsonl', '\\\\.\\pipe\\x.jsonl']) assert.strictEqual(sio.isRemotePath(p), true, p);
  assert.strictEqual(sio.isRemotePath('C:\\Users\\a\\x.jsonl'), false);
  const started = Date.now();
  assert.deepStrictEqual(c.readTurns('\\\\server.example\\share\\x.jsonl', 'C:\\x'), []);
  assert.ok(Date.now() - started < 1000, 'a UNC path must return at once');
  const root = fs.mkdtempSync(path.join(tmp, 'dir-')); fs.mkdirSync(path.join(root, 'd.jsonl'));
  assert.deepStrictEqual(c.readTurns(path.join(root, 'd.jsonl'), root), []);
});

t('B6c installScript replaces a link at the destination instead of writing through it; no predictable temp name', () => {
  const su = load('setup');
  const dir = fs.mkdtempSync(path.join(tmp, 'inst-')); const outside = path.join(dir, 'outside.txt'); fs.writeFileSync(outside, 'KEEP');
  const shipped = path.join(__dirname, '..', 'bin', 'status-strip-statusline.js'); const target = path.join(dir, 'home', 'x', 'status-strip-statusline.js');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (link(outside, target, 'file')) { su.installScript(shipped, target); assert.strictEqual(fs.readFileSync(outside, 'utf8'), 'KEEP'); } else skipped++;
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'setup.ts'), 'utf8');
  assert.doesNotMatch(src, /copyFileSync/, 'copyFileSync follows a destination link');
});

t('B6d the status-line helper writes through an exclusive random temp file and does not follow a pre-made temp link', () => {
  const sl = require('../bin/status-strip-statusline.js');
  const dir = fs.mkdtempSync(path.join(tmp, 'wa-')); const outside = path.join(dir, 'outside.txt'); fs.writeFileSync(outside, 'KEEP');
  const file = path.join(dir, 'usage.json');
  if (link(outside, path.join(dir, `.usage.json.${process.pid}.tmp`), 'file')) { sl.writeAtomic(file, '{"a":1}\n'); assert.strictEqual(fs.readFileSync(outside, 'utf8'), 'KEEP'); } else skipped++;
  const src = fs.readFileSync(path.join(__dirname, '..', 'bin', 'status-strip-statusline.js'), 'utf8');
  assert.match(src, /'wx'/, 'temp file must be created exclusively');
  assert.doesNotMatch(src, /\.\$\{process\.pid\}\.tmp/, 'predictable temp name');
});

t('S6 a home path with shell-sensitive characters is refused instead of quoted', () => {
  const su = load('setup');
  for (const bad of ['/home/a$HOME/x.js', '/home/a`x`/x.js', '/home/a"b/x.js', 'C:\\Users\\a%PATH%\\x.js', "/home/it's/x.js", '/home/a\nb/x.js', '/home/a;b/x.js', '/home/a&b/x.js'])
    assert.throws(() => su.statusLineSnippet(bad), /cannot be quoted safely/, bad);
  assert.doesNotThrow(() => su.statusLineSnippet('C:\\Users\\Jo Smith\\.claude-status-strip\\status-strip-statusline.js'));
});

// ---------- Should-fix S8-S16 ----------

t('S4 a big usage file is skipped by size before it is read, and long strings are cut to 80', () => {
  const d = load('data');
  const dir = fs.mkdtempSync(path.join(tmp, 'big-'));
  const uf = path.join(dir, 'usage.json'); fs.writeFileSync(uf, JSON.stringify({ writtenAt: new Date().toISOString(), fiveHourPct: 5, context: { transcriptPath: 'x.jsonl', sessionName: 'N'.repeat(5 << 20) } }));
  assert.strictEqual(d.readUsageFile(uf), null, 'a 5 MiB usage file must be skipped');
  fs.writeFileSync(uf, JSON.stringify({ writtenAt: new Date().toISOString(), fiveHourPct: 5, context: { transcriptPath: 'x.jsonl', sessionName: 'N'.repeat(500), folder: 'F'.repeat(500), modelId: 'M'.repeat(500) } }));
  const r = d.readUsageFile(uf);
  assert.ok(r && r.context.sessionName.length <= 80 && r.context.folder.length <= 80 && r.context.modelId.length <= 80, 'strings must be cut to 80');
});

(async () => {
  const failures = [];
  for (const [name, f] of tests) { try { await f(); n++; } catch (e) { failures.push(name); console.log('RED  ' + name + ' :: ' + String(e.message).split('\n')[0].slice(0, 160)); } }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`strip8b: ${n}/${tests.length} passed, ${failures.length} failed, ${skipped} case(s) skipped (no link permission here)`);
  if (failures.length) process.exit(1);
})();
