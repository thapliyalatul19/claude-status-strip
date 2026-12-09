// Found in an independent review (filesystem): the independent review's remaining items, as behaviour tests with synthetic data only.
// Directory links are built as junctions (no privilege needed on Windows). A case that cannot build a link says so and is counted.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'css-s10b6-'));
let n = 0, skipped = 0;
const tests = [];
const t = (name, f) => tests.push([name, f]);
const load = (m) => require('../out/' + m + '.js');
const helperPath = path.join(__dirname, '..', 'bin', 'status-strip-statusline.js');
function junction(target, at) {
  try { fs.symlinkSync(target, at, 'junction'); return true; } catch { return false; }
}
const INPUT = JSON.stringify({ rate_limits: { five_hour: { used_percentage: 12, resets_at: 4102444800 } } });
const LINE = JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 4321 } } }) + '\n';
const homeEnv = (home) => ({ ...process.env, HOME: home, USERPROFILE: home, CLAUDE_STATUS_STRIP_FILE: '' });

t('B6.1 the status-line helper does not write through a linked ~/.claude-status-strip', () => {
  const home = fs.mkdtempSync(path.join(tmp, 'home1-')); const outside = fs.mkdtempSync(path.join(tmp, 'out1-'));
  if (!junction(outside, path.join(home, '.claude-status-strip'))) { skipped++; return; }
  const r = spawnSync(process.execPath, [helperPath], { input: INPUT, env: homeEnv(home), encoding: 'utf8', timeout: 20000 });
  assert.strictEqual(r.status, 0, 'a status line must never fail the session');
  assert.deepStrictEqual(fs.readdirSync(outside), [], 'nothing may be written outside through the link');
  assert.ok(r.stdout.includes('5h 12%'), 'the status line is still printed');
});
t('B6.1b the helper does not write through a linked parent of the folder either', () => {
  const home = fs.mkdtempSync(path.join(tmp, 'home1b-')); const outside = fs.mkdtempSync(path.join(tmp, 'out1b-'));
  fs.mkdirSync(path.join(outside, '.claude-status-strip'));
  // home itself is a real folder; its child is a link to a folder that already holds the target folder
  const sub = path.join(home, 'sub'); if (!junction(outside, sub)) { skipped++; return; }
  const r = spawnSync(process.execPath, [helperPath, '--out', path.join(sub, 'x', 'usage.json')], { input: INPUT, env: homeEnv(home), encoding: 'utf8', timeout: 20000 });
  assert.strictEqual(r.status, 0);
  // a deliberate --out path is the documented exception: it IS written (the user chose it)
  assert.ok(fs.existsSync(path.join(outside, 'x', 'usage.json')), 'an explicit --out path is the user\'s own choice and still works');
});
t('B6.1c the default folder, when real, still gets the file (and nothing else)', () => {
  const home = fs.mkdtempSync(path.join(tmp, 'home1c-'));
  const r = spawnSync(process.execPath, [helperPath], { input: INPUT, env: homeEnv(home), encoding: 'utf8', timeout: 20000 });
  assert.strictEqual(r.status, 0);
  assert.deepStrictEqual(fs.readdirSync(path.join(home, '.claude-status-strip')), ['usage.json']);
});
t('B6.2 a capped read does not follow a linked parent folder', () => {
  const sio = load('safeio');
  const home = fs.mkdtempSync(path.join(tmp, 'home2-')); const outside = fs.mkdtempSync(path.join(tmp, 'out2-'));
  fs.writeFileSync(path.join(outside, 'f.json'), '{"x":1}');
  fs.mkdirSync(path.join(home, 'real')); fs.writeFileSync(path.join(home, 'real', 'f.json'), '{"x":2}');
  assert.strictEqual(sio.readCapped(path.join(home, 'real', 'f.json'), 100, home), '{"x":2}');
  if (!junction(outside, path.join(home, 'lnk'))) { skipped++; return; }
  assert.strictEqual(sio.readCapped(path.join(home, 'lnk', 'f.json'), 100, home), null);
  // a link two levels up
  fs.mkdirSync(path.join(outside, 'deep')); fs.writeFileSync(path.join(outside, 'deep', 'g.json'), '{}');
  assert.strictEqual(sio.readCapped(path.join(home, 'lnk', 'deep', 'g.json'), 100, home), null);
});
t('B6.2b the schedule file and the usage file are read with the same rule', () => {
  const home = fs.mkdtempSync(path.join(tmp, 'home2b-')); const outside = fs.mkdtempSync(path.join(tmp, 'out2b-'));
  fs.writeFileSync(path.join(outside, 'usage.json'), JSON.stringify({ fiveHourPct: 5, writtenAt: new Date().toISOString() }));
  const dir = path.join(home, '.claude-status-strip');
  if (!junction(outside, dir)) { skipped++; return; }
  const d = load('data');
  assert.strictEqual(d.readUsageFile(path.join(dir, 'usage.json')), null, 'default usage file behind a linked folder is not read');
});
t('B6.3 a linked projects root is refused', () => {
  const c = load('context');
  const base = fs.mkdtempSync(path.join(tmp, 'home3-')); const real = fs.mkdtempSync(path.join(tmp, 'realproj-'));
  fs.writeFileSync(path.join(real, 'a.jsonl'), LINE);
  const root = path.join(base, 'projects');
  if (!junction(real, root)) { skipped++; return; }
  assert.deepStrictEqual(c.readTurns(path.join(root, 'a.jsonl'), root), [], 'the root itself is a link: nothing is read');
  // control: a real root works
  const good = path.join(base, 'good'); fs.mkdirSync(good); fs.writeFileSync(path.join(good, 'a.jsonl'), LINE);
  assert.deepStrictEqual(c.readTurns(path.join(good, 'a.jsonl'), good).map((x) => x.tokens), [4321]);
});
t('B6.3b a link between the home folder and the projects root is refused too (default root rule)', () => {
  const sio = load('safeio');
  const home = fs.mkdtempSync(path.join(tmp, 'home3b-')); const real = fs.mkdtempSync(path.join(tmp, 'realclaude-'));
  fs.mkdirSync(path.join(real, 'projects')); fs.writeFileSync(path.join(real, 'projects', 'a.jsonl'), LINE);
  if (!junction(real, path.join(home, '.claude'))) { skipped++; return; }
  const root = path.join(home, '.claude', 'projects');
  assert.strictEqual(sio.resolveContained(path.join(root, 'a.jsonl'), root, home), null);
});
t('B6.4 the transcript is checked after it is opened: a folder swapped for a link at the last moment is caught', () => {
  const c = load('context');
  const base = fs.mkdtempSync(path.join(tmp, 'home4-')); const outside = fs.mkdtempSync(path.join(tmp, 'out4-'));
  const root = path.join(base, 'projects'); fs.mkdirSync(path.join(root, 's'), { recursive: true });
  fs.writeFileSync(path.join(root, 's', 'a.jsonl'), LINE);
  fs.writeFileSync(path.join(outside, 'a.jsonl'), JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 9999 } } }) + '\n');
  const origOpen = fs.openSync; let swapped = false;
  fs.openSync = function (p, ...rest) {
    if (!swapped && String(p).endsWith('a.jsonl')) {
      swapped = true;
      try { fs.renameSync(path.join(root, 's'), path.join(root, 's-moved')); } catch { /* cannot swap here */ }
      if (!junction(outside, path.join(root, 's'))) skipped++;
    }
    return origOpen.call(fs, p, ...rest);
  };
  try {
    const turns = c.readTurns(path.join(root, 's', 'a.jsonl'), root).map((x) => x.tokens);
    assert.ok(!turns.includes(9999), 'the file behind the swapped-in link must not be read: ' + JSON.stringify(turns));
  } finally { fs.openSync = origOpen; }
});
t('B6.4b safeio opens first and then checks the opened handle (source shape)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'safeio.ts'), 'utf8');
  assert.match(src, /export function openChecked/);
  assert.match(src, /fstatSync\(fd/);
  const ctx = fs.readFileSync(path.join(__dirname, '..', 'src', 'context.ts'), 'utf8');
  assert.doesNotMatch(ctx, /statSync\(file\)/, 'transcript must not be stat-ed by name before the open');
});
t('B6.5 the stdin read stops at the cap: it does not read everything and cut afterwards', () => {
  const sl = require('../bin/status-strip-statusline.js');
  assert.strictEqual(typeof sl.readBounded, 'function', 'readBounded exported');
  let asked = 0;
  const chunk = 65536;
  const fake = (buf, off, len) => { asked += len; buf.fill(0x20, off, off + len); return len; }; // an endless stream
  const out = sl.readBounded(fake, 1 << 20);
  assert.ok(out.length <= (1 << 20), 'at most the cap is kept');
  assert.ok(asked <= (1 << 20) + chunk, 'asked for ' + asked + ' bytes from an endless stream');
});
t('B6.5b a real 30 MB pipe does not hang or fail the status line', () => {
  const big = Buffer.alloc(30 * 1024 * 1024, 0x20);
  const home = fs.mkdtempSync(path.join(tmp, 'home5-'));
  const r = spawnSync(process.execPath, [helperPath], { input: big, env: homeEnv(home), encoding: 'utf8', timeout: 30000, maxBuffer: 1 << 24 });
  assert.strictEqual(r.status, 0);
  assert.ok(r.stdout.length > 0);
});

// Found in an independent review: the parent-folder link check must run BEFORE the open, so a linked path is never opened at all.
function countOpens(fn) {
  const origOpen = fs.openSync, origRead = fs.readSync; let opens = 0, reads = 0;
  fs.openSync = function (...a) { opens++; return origOpen.apply(fs, a); };
  fs.readSync = function (...a) { reads++; return origRead.apply(fs, a); };
  let result;
  try { result = fn(); } finally { fs.openSync = origOpen; fs.readSync = origRead; }
  return { result, opens, reads };
}
t('B6.6 safeio: a path under a linked parent folder is refused with zero opens and zero reads; a normal path still reads', () => {
  const sio = load('safeio');
  const base = fs.mkdtempSync(path.join(tmp, 'home6-')); const outside = fs.mkdtempSync(path.join(tmp, 'out6-'));
  fs.writeFileSync(path.join(outside, 'a.json'), '{"x":1}');
  fs.mkdirSync(path.join(base, 'plain')); fs.writeFileSync(path.join(base, 'plain', 'a.json'), '{"x":2}');
  const ok = countOpens(() => sio.readCapped(path.join(base, 'plain', 'a.json'), 1000, base));
  assert.strictEqual(ok.result, '{"x":2}'); assert.ok(ok.opens >= 1);
  if (!junction(outside, path.join(base, 'linked'))) { skipped++; return; }
  const r = countOpens(() => sio.readCapped(path.join(base, 'linked', 'a.json'), 1000, base));
  assert.deepStrictEqual({ result: r.result, opens: r.opens, reads: r.reads }, { result: null, opens: 0, reads: 0 });
});
t('B6.7 status-line helper: the previous-usage file under a linked parent folder is refused with zero opens and zero reads; a normal one still reads', () => {
  const h = require(helperPath);
  const base = fs.mkdtempSync(path.join(tmp, 'home7-')); const outside = fs.mkdtempSync(path.join(tmp, 'out7-'));
  const rec = JSON.stringify({ writtenAt: '2026-01-01T00:00:00.000Z', fiveHourPct: 5 });
  fs.writeFileSync(path.join(outside, 'usage.json'), rec);
  fs.mkdirSync(path.join(base, 'plain')); fs.writeFileSync(path.join(base, 'plain', 'usage.json'), rec);
  const ok = countOpens(() => h.readPrevious(path.join(base, 'plain', 'usage.json'), base));
  assert.ok(ok.result && ok.opens >= 1);
  if (!junction(outside, path.join(base, 'linked'))) { skipped++; return; }
  const r = countOpens(() => h.readPrevious(path.join(base, 'linked', 'usage.json'), base));
  assert.deepStrictEqual({ result: r.result, opens: r.opens, reads: r.reads }, { result: null, opens: 0, reads: 0 });
});

(async () => {
  const failures = [];
  for (const [name, f] of tests) { try { await f(); n++; } catch (e) { failures.push(name); console.log('RED  ' + name + ' :: ' + String(e.message).split('\n')[0].slice(0, 200)); } }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`filesystem: ${n}/${tests.length} passed, ${failures.length} failed, ${skipped} case(s) skipped (no link permission here)`);
  if (failures.length) process.exit(1);
})();
