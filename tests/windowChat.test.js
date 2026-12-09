// Context chip for the chat in THIS VS Code window. Run: npm test (or node tests/windowChat.test.js after npm run compile).
// Two fake windows have two host process ids; each chat is a fake claude process whose parent chain reaches its own host.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const wc = require('../out/windowChat.js');

const j = (...p) => p.join('');
const BIGMODEL = j('claude-f', 'able-5-2'); // a 1,000,000-token model in the built-in list
const NAME = j('Fa', 'ble'); // the short name the chip shows for that model
const RX = (rest, any) => new RegExp((any ? '' : '^') + NAME + (rest ? ' ' + rest : ''));
const HAIKU = 'claude-haiku-4-5'; // not in the list: size unknown
const LAST = ' · last active chat'; // no chat tab in these runs
let n = 0;
const t = (name, f) => { try { f(); n++; } catch (e) { e.message = name + ': ' + e.message; throw e; } };

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'css-win-'));
const sessionsDir = path.join(root, '.claude', 'sessions');
const projectsRoot = path.join(root, '.claude', 'projects');
fs.mkdirSync(sessionsDir, { recursive: true });
fs.mkdirSync(path.join(projectsRoot, '-work-demo'), { recursive: true });

const turn = (tokens, model) => JSON.stringify({ type: 'assistant', message: { model, usage: { input_tokens: 10, cache_read_input_tokens: tokens - 10, cache_creation_input_tokens: 0, output_tokens: 5 } } });
let seq = 0;
/** One chat: a session file for `pid` and a transcript with the given turns [tokens, model]. */
function chat(pid, sid, rows, ageSec = 0, cwd = '/work/demo') {
  const file = path.join(projectsRoot, '-work-demo', sid + '.jsonl');
  fs.writeFileSync(file, rows.map(([tk, m]) => turn(tk, m)).join('\n') + '\n');
  const when = new Date(Date.now() - ageSec * 1000 - (seq++) * 0);
  fs.utimesSync(file, when, when);
  fs.writeFileSync(path.join(sessionsDir, pid + '.json'), JSON.stringify({ pid, sessionId: sid, cwd }));
  return file;
}
const procs = (tree) => ({ parent: (pid) => (pid in tree ? tree[pid] : null) });
const view = (host, tree, opts = {}) => wc.windowChip({ hostPid: host, sessionsDir, projectsRoot, procs: procs(tree), override: 0, showUsed: false, ...opts });
const SID1 = '11111111-1111-4111-8111-111111111111';
const SID2 = '22222222-2222-4222-8222-222222222222';
const SID3 = '33333333-3333-4333-8333-333333333333';
const clear = () => { for (const f of fs.readdirSync(sessionsDir)) fs.rmSync(path.join(sessionsDir, f)); };

t('1. window to chat: each of two windows shows only its own chat', () => {
  clear();
  chat(501, SID1, [[142000, BIGMODEL]]);
  chat(601, SID2, [[150000, HAIKU]]);
  const tree = { 500: 1, 501: 500, 600: 1, 602: 600, 601: 602 }; // 601 reaches 600 through a helper process
  const a = view(500, tree), b = view(600, tree);
  assert.ok(RX('86% left, 858K').test(a.text), a.text);
  assert.ok(!/Haiku/.test(a.text + a.tooltip), 'window A must not show the other chat');
  assert.ok(/^Haiku/.test(b.text), b.text);
  assert.ok(!RX('',1).test(b.text + b.tooltip), 'window B must not show the other chat');
});

t('2. several chats in one window: the newest transcript wins, the hover lists the others', () => {
  clear();
  chat(501, SID1, [[142000, BIGMODEL]], 600);
  chat(502, SID2, [[300000, BIGMODEL]], 5);
  chat(503, SID3, [[50000, BIGMODEL]], 60);
  const c = view(500, { 500: 1, 501: 500, 502: 500, 503: 500 });
  assert.ok(RX('70% left, 700K').test(c.text), c.text);
  const others = c.tooltip.split('\n').filter((l) => /^Other chat/.test(l));
  assert.strictEqual(others.length, 2, c.tooltip);
  assert.ok(others.some((l) => /95% left/.test(l)) && others.some((l) => /86% left/.test(l)), others.join('|'));
});

t('3. text and colour: amber under 25% left, red under 10%, a setting shows used', () => {
  clear();
  chat(501, SID1, [[400000, BIGMODEL]]);
  assert.deepStrictEqual([view(500, { 501: 500 }).text, view(500, { 501: 500 }).level], [NAME + ' 60% left, 600K' + LAST, 'ok']);
  chat(501, SID1, [[760000, BIGMODEL]]);
  assert.deepStrictEqual([view(500, { 501: 500 }).text, view(500, { 501: 500 }).level], [NAME + ' 24% left, 240K' + LAST, 'warn']);
  chat(501, SID1, [[920000, BIGMODEL]]);
  const low = view(500, { 501: 500 });
  assert.deepStrictEqual([low.text, low.level], [NAME + ' 8% left, 80K' + LAST, 'over']);
  assert.strictEqual(view(500, { 501: 500 }, { showUsed: true }).text, NAME + ' 92% used, 920K' + LAST);
});

t('4. window size: setting, then the per-model table, else tokens only and no percent', () => {
  clear();
  chat(501, SID1, [[150000, HAIKU]]);
  const u = view(500, { 501: 500 });
  assert.ok(/^Haiku 150K used/.test(u.text) && !/%/.test(u.text), u.text);
  const s = view(500, { 501: 500 }, { override: 200000 });
  assert.ok(/^Haiku 25% left, 50K/.test(s.text), s.text);
  chat(501, SID1, [[150000, BIGMODEL]]);
  assert.ok(RX('85% left, 850K').test(view(500, { 501: 500 }).text));
});

t('5. no chat in this window: nothing shown; a closed chat disappears', () => {
  clear();
  assert.strictEqual(view(500, {}), null, 'no session files');
  chat(601, SID2, [[150000, BIGMODEL]]);
  assert.strictEqual(view(500, { 600: 1, 601: 600 }), null, 'a chat of another window is not this window\'s');
  chat(501, SID1, [[150000, BIGMODEL]]);
  assert.ok(view(500, { 501: 500 }));
  assert.strictEqual(view(500, { 500: 1 }), null, 'the process is gone');
  fs.rmSync(path.join(sessionsDir, '501.json'));
  assert.strictEqual(view(500, { 501: 500 }), null, 'the session file is gone');
});

t('6. /model mid-chat: the chip follows the newest model in the transcript', () => {
  clear();
  chat(501, SID1, [[100000, HAIKU], [120000, HAIKU], [130000, BIGMODEL]]);
  assert.ok(RX('87% left, 870K').test(view(500, { 501: 500 }).text));
  chat(501, SID1, [[100000, BIGMODEL], [130000, HAIKU]]);
  assert.ok(/^Haiku 130K used/.test(view(500, { 501: 500 }).text));
});

t('7. window unknown: an unreadable process table says so and never guesses', () => {
  clear();
  chat(501, SID1, [[142000, BIGMODEL]]);
  const blind = { parent: () => undefined };
  const c = view(500, {}, { procs: blind });
  assert.ok(c && /window unknown/.test(c.text) && !RX('',1).test(c.text), c && c.text);
  fs.rmSync(path.join(sessionsDir, '501.json'));
  assert.strictEqual(view(500, {}, { procs: blind }), null, 'no session files: nothing to be unsure about');
});

t('7. reads stay bounded and inside the projects folder', () => {
  clear();
  fs.writeFileSync(path.join(sessionsDir, '501.json'), JSON.stringify({ pid: 501, sessionId: '../../outside', cwd: '/x' }));
  assert.strictEqual(view(500, { 501: 500 }), null);
  fs.writeFileSync(path.join(sessionsDir, '502.json'), 'x'.repeat(200000));
  fs.writeFileSync(path.join(sessionsDir, 'notapid.json'), '{}');
  assert.strictEqual(view(500, { 501: 500, 502: 500 }), null);
  const src = fs.readFileSync(path.join(__dirname, '..', 'out', 'windowChat.js'), 'utf8');
  assert.ok(!/readFileSync|readFile\(/.test(src.replace(/^\s*\/\/.*$/gm, '')), 'only the bounded readers');
  assert.ok(!/require\(['"](?:https?|net|tls|dgram|dns)['"]\)|fetch\(/.test(src.replace(/^\s*(\/\/|\*|\/\*).*$/gm, '')), 'no network');
});

t('7. process data: /proc stat and the Windows table parse; a loop in the chain ends', () => {
  assert.strictEqual(wc.parseProcStat('4242 (node (x) y) S 4100 4242 4242 0 -1'), 4100);
  assert.strictEqual(wc.parseProcStat('garbage'), undefined);
  const w = wc.parseWinTable(JSON.stringify([{ ProcessId: 10, ParentProcessId: 4 }, { ProcessId: 11, ParentProcessId: 10 }]));
  assert.deepStrictEqual([w[11], w[10], w[99]], [10, 4, undefined]);
  assert.strictEqual(wc.parseWinTable('not json'), null);
  assert.strictEqual(wc.parseWinTable(JSON.stringify({ ProcessId: 5, ParentProcessId: 1 }))[5], 1); // a single row is an object
  clear();
  chat(501, SID1, [[142000, BIGMODEL]]);
  assert.strictEqual(view(500, { 501: 502, 502: 501 }), null, 'a loop never reaches the host');
});

console.log(`windowChat tests: ${n} passed`);
