// The window-matching lookup must not start a process again and again. Run: npm test (or node tests/windowChatCache.test.js after npm run compile).
// A fake process starter counts every launch; a fake clock lets ten minutes pass in a moment.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const wc = require('../out/windowChat.js');

const j = (...p) => p.join('');
const BIGMODEL = j('claude-f', 'able-5-2');
let n = 0;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'css-cache-'));
const sessionsDir = path.join(root, '.claude', 'sessions');
const projectsRoot = path.join(root, '.claude', 'projects');
fs.mkdirSync(sessionsDir, { recursive: true });
fs.mkdirSync(path.join(projectsRoot, '-work-demo'), { recursive: true });
fs.mkdirSync(path.join(projectsRoot, '-work-other'), { recursive: true });
const turn = JSON.stringify({ type: 'assistant', message: { model: BIGMODEL, usage: { input_tokens: 10, cache_read_input_tokens: 141990, cache_creation_input_tokens: 0, output_tokens: 5 } } });
const SID = (c) => `${c.repeat(8)}-${c.repeat(4)}-4${c.repeat(3)}-8${c.repeat(3)}-${c.repeat(12)}`;
function chat(pid, sid, cwd = '/work/demo', ageSec = 0) {
  const dir = '-' + cwd.replace(/^\//, '').replace(/[^A-Za-z0-9]/g, '-');
  const file = path.join(projectsRoot, dir, sid + '.jsonl');
  fs.writeFileSync(file, turn + '\n');
  const when = new Date(Date.now() - ageSec * 1000);
  fs.utimesSync(file, when, when);
  fs.writeFileSync(path.join(sessionsDir, pid + '.json'), JSON.stringify({ pid, sessionId: sid, cwd }));
}
const clear = () => { for (const f of fs.readdirSync(sessionsDir)) fs.rmSync(path.join(sessionsDir, f)); };

/** A machine: a process tree, a clock, a launch counter. exec answers like PowerShell would, a moment later. */
function machine(tree) {
  const m = { clock: 1000000, calls: 0, fail: false, tree, alivePids: null };
  m.exec = (file, args, opts, cb) => {
    m.calls++;
    const fail = m.fail;
    queueMicrotask(() => fail ? cb(new Error('boom'), '') : cb(null, JSON.stringify(Object.entries(m.tree).map(([p, q]) => ({ ProcessId: Number(p), ParentProcessId: q })))));
  };
  m.procs = new wc.SystemProcs({ platform: 'win32', exec: m.exec, now: () => m.clock, alive: (p) => (m.alivePids ? m.alivePids.has(p) : p in m.tree) });
  m.changed = 0;
  m.resolver = new wc.WindowResolver({ hostPid: 500, procs: m.procs, now: () => m.clock, onChange: () => { m.changed++; } });
  m.view = (opts = {}) => wc.windowChip({ hostPid: 500, sessionsDir, projectsRoot, procs: m.procs, resolver: m.resolver, override: 0, showUsed: false, ...opts });
  m.step = async (sec) => { m.clock += sec * 1000; const c = m.view(); await new Promise((r) => setImmediate(r)); return m.view() || c; };
  return m;
}
const settle = () => new Promise((r) => setImmediate(r));
const t = async (name, f) => { try { await f(); n++; } catch (e) { e.message = name + ': ' + e.message; throw e; } };

(async () => {
  await t('a. one chat is resolved once; ten minutes with no new chat start nothing', async () => {
    clear(); chat(501, SID('1'));
    const m = machine({ 500: 1, 501: 500 });
    assert.strictEqual(m.view(), null, 'first look: the answer is still being fetched, nothing is guessed');
    await settle();
    const c = m.view();
    assert.ok(c && /86% left/.test(c.text), c && c.text);
    assert.strictEqual(m.calls, 1);
    for (let s = 0; s < 20; s++) { m.clock += 30000; assert.ok(m.view()); await settle(); }
    assert.strictEqual(m.calls, 1, 'ten simulated minutes, one launch in total');
  });

  await t('a2. no chat at all: no launch, ever', async () => {
    clear();
    const m = machine({ 500: 1 });
    for (let s = 0; s < 20; s++) { m.clock += 30000; assert.strictEqual(m.view(), null); await settle(); }
    assert.strictEqual(m.calls, 0);
  });

  await t('a3. one new chat: exactly one more launch; the old chat is not looked up again', async () => {
    clear(); chat(501, SID('1'));
    const m = machine({ 500: 1, 501: 500 });
    m.view(); await settle();
    assert.strictEqual(m.calls, 1);
    m.clock += 5 * 60000;
    chat(601, SID('2'), '/work/demo', 1); m.tree[601] = 500;
    m.view(); await settle();
    assert.strictEqual(m.calls, 2);
    for (let s = 0; s < 10; s++) { m.clock += 30000; m.view(); await settle(); }
    assert.strictEqual(m.calls, 2);
    const c = m.view();
    assert.strictEqual(c.tooltip.split('\n').filter((l) => /^Other chat/.test(l)).length, 1, 'both chats are this window\'s');
  });

  await t('a4. a chat of another window is remembered as "not mine" and not looked up again', async () => {
    clear(); chat(601, SID('2'));
    const m = machine({ 500: 1, 600: 1, 601: 600 });
    m.view(); await settle();
    for (let s = 0; s < 10; s++) { m.clock += 30000; assert.strictEqual(m.view(), null); await settle(); }
    assert.strictEqual(m.calls, 1);
  });

  await t('a5. a new process on a reused pid (new session id) is looked up; a dead pid costs nothing', async () => {
    clear(); chat(501, SID('1'));
    const m = machine({ 500: 1, 501: 500 });
    m.view(); await settle();
    chat(501, SID('3')); m.clock += 60000;
    m.view(); await settle();
    assert.strictEqual(m.calls, 2);
    m.alivePids = new Set([500]); // the chat's process has gone, its session file is still there
    m.clock += 60000;
    assert.strictEqual(m.view(), null);
    await settle();
    assert.strictEqual(m.calls, 2, 'no launch for a process that is not running');
  });

  await t('a6. two looks less than 20 seconds apart: one launch', async () => {
    clear(); chat(501, SID('1')); chat(601, SID('2'), '/work/demo', 9);
    const m = machine({ 500: 1, 501: 500, 600: 1, 601: 600 });
    m.view(); m.view(); m.view(); await settle();
    assert.strictEqual(m.calls, 1);
  });

  await t('a7. 3 failed tries for one pid: "window unknown", and no further launch for it', async () => {
    clear(); chat(501, SID('1'));
    const m = machine({ 500: 1, 501: 500 });
    m.fail = true;
    for (let i = 0; i < 3; i++) { m.view(); await settle(); m.clock += 21000; }
    assert.strictEqual(m.calls, 3);
    const c = m.view();
    assert.ok(c && /window unknown/.test(c.text), c && c.text);
    for (let s = 0; s < 20; s++) { m.clock += 30000; m.view(); await settle(); }
    assert.strictEqual(m.calls, 3, 'it gave up');
    m.fail = false; chat(601, SID('2'), '/work/demo', 1); m.tree[601] = 500;
    m.view(); await settle();
    assert.strictEqual(m.calls, 4, 'a new chat is still looked up');
    assert.ok(/86% left/.test(m.view().text));
  });

  await t('c. matching off: zero launches, the newest chat of the workspace folder, labelled', async () => {
    clear();
    chat(501, SID('1'), '/work/demo', 300);
    chat(601, SID('2'), '/work/demo', 10);
    chat(701, SID('4'), '/work/other', 1);
    const m = machine({});
    m.alivePids = new Set([501, 601, 701]);
    const opts = { matchWindow: false, folders: ['/work/demo'] };
    for (let s = 0; s < 20; s++) { m.clock += 30000; assert.ok(m.view(opts)); await settle(); }
    assert.strictEqual(m.calls, 0);
    const c = m.view(opts);
    assert.ok(/newest chat in this folder/i.test(c.tooltip) && /newest chat in this folder/i.test(c.text), c.text);
    assert.ok(/folder demo/.test(c.tooltip) && !/other/.test(c.tooltip), c.tooltip);
    assert.strictEqual(m.view({ matchWindow: false, folders: [] }), null, 'no folder open: nothing to show');
    const on = machine({ 500: 1, 501: 500 }); on.view(); await settle();
    assert.ok(on.view() && !/newest chat in this folder/i.test(on.view().text), 'matching on: no such label');
  });

  console.log(`windowChatCache tests: ${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
