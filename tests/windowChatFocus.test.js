// The Context chip follows the chat tab you are in, and never a helper process. Run: npm test.
// A stand-in editor module answers the tab questions; a fake process tree says who started whom.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const editor = { active: null, tabs: [] };
const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'vscode') {
    return { window: { tabGroups: { get activeTabGroup() { return { activeTab: editor.active }; }, get all() { return [{ tabs: editor.tabs }]; } } } };
  }
  return realLoad.call(this, request, ...rest);
};
const wc = require('../out/windowChat.js');
const ctx = require('../out/context.js');

const j = (...p) => p.join('');
const BIG = j('claude-op', 'us-5-5');
const MID = j('claude-son', 'net-5-5');
const SMALL = 'claude-haiku-5-5';
const OLDER = j('claude-op', 'us-4-8'); // not in the built-in list
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'css-focus-'));
const home = path.join(root, '.claude');
const sessionsDir = path.join(home, 'sessions');
const projectsRoot = path.join(home, 'projects');
const projectDir = path.join(projectsRoot, '-work-demo');
fs.mkdirSync(sessionsDir, { recursive: true });
fs.mkdirSync(projectDir, { recursive: true });
const sid = (c) => `${c.repeat(8)}-${c.repeat(4)}-4${c.repeat(3)}-8${c.repeat(3)}-${c.repeat(12)}`;

const turn = (tokens, model, extra = {}) => JSON.stringify({ type: 'assistant', ...extra, message: { model, usage: { input_tokens: 10, cache_read_input_tokens: tokens - 10, cache_creation_input_tokens: 0, output_tokens: 5 } } });
function chat(pid, c, { title, model, tokens, age = 100, entrypoint = 'claude-vscode', extraLines = [], titleType = 'ai-title' }) {
  const file = path.join(projectDir, sid(c) + '.jsonl');
  const head = title ? [JSON.stringify(titleType === 'ai-title' ? { type: 'ai-title', aiTitle: title } : { type: 'custom-title', customTitle: title })] : [];
  fs.writeFileSync(file, [...head, turn(tokens, model), ...extraLines].join('\n') + '\n');
  const when = new Date(Date.now() - age * 1000);
  fs.utimesSync(file, when, when);
  fs.writeFileSync(path.join(sessionsDir, pid + '.json'), JSON.stringify({ pid, sessionId: sid(c), cwd: '/work/demo', kind: 'interactive', entrypoint }));
}
function reset(settingsModel) {
  for (const f of fs.readdirSync(sessionsDir)) fs.rmSync(path.join(sessionsDir, f));
  const s = path.join(home, 'settings.json');
  if (settingsModel) fs.writeFileSync(s, JSON.stringify({ model: settingsModel })); else fs.rmSync(s, { force: true });
  editor.active = null; editor.tabs = [];
}
const chatTab = (label) => ({ label, input: { viewType: 'mainThreadWebview-claudeVSCodePanel' } });
const fileTab = (label) => ({ label, input: {} });
const focus = (label) => { let t = editor.tabs.find((x) => x.label === label); if (!t) { t = chatTab(label); editor.tabs.push(t); } editor.active = t; };
const procs = (tree) => ({ parent: (pid) => (pid in tree ? tree[pid] : null) });
function windowOf(tree, override = 1000000) { // a set size, so these checks are about which chat is shown, not its size
  const p = procs(tree);
  const resolver = new wc.WindowResolver({ hostPid: 500, procs: p });
  return () => wc.windowChip({ hostPid: 500, sessionsDir, projectsRoot, procs: p, resolver, override, showUsed: false });
}
const FOUR = { 501: 500, 502: 500, 503: 500, 504: 500 };
function four() {
  chat(501, '1', { title: 'Alpha plan', model: BIG, tokens: 100000, age: 400 });
  chat(502, '2', { title: 'Bravo fix', model: MID, tokens: 200000, age: 300 });
  chat(503, '3', { title: 'Charlie notes', model: SMALL, tokens: 300000, age: 200 });
  chat(504, '4', { title: 'Delta review of the long running data job', model: BIG, tokens: 400000, age: 10, titleType: 'custom-title' });
}

let n = 0; const bad = [];
const t = (name, f) => { try { f(); n++; } catch (e) { bad.push(name + ': ' + String(e.message).split('\n')[0]); } };

t('focus A, B, A: the chip follows each change', () => {
  reset(); four();
  const view = windowOf(FOUR);
  focus('Alpha plan'); assert.match(view().text, /^Op.s 90% left, 900K$/);
  focus('Bravo fix'); assert.match(view().text, /^S.nnet 80% left, 800K$/);
  focus('Alpha plan'); assert.match(view().text, /^Op.s 90% left, 900K$/);
});

t('a shortened tab label matches by its start', () => {
  reset(); four();
  chat(501, '1', { title: 'Alpha plan for the spring planting beds', model: BIG, tokens: 100000, age: 400 }); // not the newest
  const view = windowOf(FOUR);
  focus('Alpha plan for the sprin…');
  assert.match(view().text, /^Op.s 90% left, 900K$/);
});

t('a code file tab keeps the chat you were in; closing that chat tab ends it, with the label', () => {
  reset(); four();
  const view = windowOf(FOUR);
  focus('Bravo fix'); view();
  const code = fileTab('main.ts'); editor.tabs.push(code); editor.active = code;
  assert.match(view().text, /^S.nnet 80% left, 800K$/);
  editor.tabs = [code];
  assert.match(view().text, /60% left, 600K · last active chat$/);
});

t('no chat tab, no match, or two matches: the last written chat, and the chip says so', () => {
  reset(); four();
  chat(502, '2', { title: 'Alpha plan', model: MID, tokens: 200000, age: 300 });
  const view = windowOf(FOUR);
  assert.match(view().text, /60% left, 600K · last active chat$/, 'side bar: no tab');
  focus('Nothing like it'); assert.match(view().text, /60% left, 600K · last active chat$/, 'no match');
  focus('Alpha plan'); assert.match(view().text, /60% left, 600K · last active chat$/, 'two matches');
  assert.match(view().bar, /last active chat/);
});

t('a helper started by a chat and written last does not take the chip', () => {
  reset(); four();
  chat(701, '7', { model: MID, tokens: 77000, age: 0 }); // says claude-vscode; its parent chain passes through chat 501
  const view = windowOf({ ...FOUR, 700: 501, 701: 700 });
  focus('Alpha plan'); assert.match(view().text, /^Op.s 90% left/);
  editor.active = null; editor.tabs = [];
  const c = view();
  assert.match(c.text, /60% left, 600K · last active chat$/, c.text);
  assert.ok(!/77K/.test(c.text));
});

t('a print-mode child (entrypoint sdk-cli) is ignored, even directly under the window', () => {
  reset();
  chat(501, '1', { title: 'Alpha plan', model: BIG, tokens: 100000, age: 400 });
  chat(601, '6', { title: 'Alpha plan', model: MID, tokens: 50000, age: 0, entrypoint: 'sdk-cli' });
  const view = windowOf({ 501: 500, 601: 500 });
  focus('Alpha plan');
  assert.match(view().text, /^Op.s 90% left, 900K$/);
});

t('a subagent (sidechain) entry written last gives neither tokens nor model', () => {
  reset();
  chat(501, '1', { title: 'Alpha plan', model: BIG, tokens: 100000, extraLines: [turn(5000, MID, { isSidechain: true })] });
  focus('Alpha plan');
  assert.match(windowOf({ 501: 500 })().text, /^Op.s 90% left, 900K$/);
});

t('settings alias opus[1m] gives a 1,000,000 window to a full id of that family', () => {
  for (const model of [BIG, OLDER]) {
    reset('opus[1m]');
    chat(501, '1', { title: 'Alpha plan', model, tokens: 142000 });
    focus('Alpha plan');
    assert.match(windowOf({ 501: 500 }, 0)().text, /^Op.s 86% left, 858K$/, model);
  }
});

t('an alias of another family, or without 1m, sizes nothing', () => {
  for (const alias of ['haiku[1m]', ['op', 'us'].join('')]) {
    reset(alias);
    chat(501, '1', { title: 'Alpha plan', model: OLDER, tokens: 142000 });
    focus('Alpha plan');
    assert.match(windowOf({ 501: 500 }, 0)().text, /142K used · window size unknown/, alias);
  }
});

t('the built-in list: six ids, a dated form, and nothing else', () => {
  const big = [j('claude-f', 'able-5'), j('claude-f', 'able-5-1'), j('claude-f', 'able-5-2'), BIG, MID, SMALL];
  for (const id of [...big, SMALL + '-20261001']) assert.strictEqual(ctx.windowFor(null, 0, id).size, 1000000, id);
  for (const id of [OLDER, 'claude-haiku-4-5', 'claude-haiku-5-6', 'claude-mystery-9', SMALL + '-x']) assert.strictEqual(ctx.windowFor(null, 0, id).size, 0, id);
});

t('hover: each other chat on one line (title, model, left), then the helper processes', () => {
  reset(); four();
  chat(701, '7', { model: MID, tokens: 77000, age: 0 });
  chat(702, '8', { model: SMALL, tokens: 12000, age: 5, entrypoint: 'sdk-cli' });
  const view = windowOf({ ...FOUR, 701: 501, 702: 502 });
  focus('Alpha plan');
  const lines = view().tooltip.split('\n');
  const others = lines.filter((l) => /^Other chat/.test(l));
  assert.strictEqual(others.length, 3, lines.join('|'));
  assert.ok(others.some((l) => /Bravo fix · S.nnet 80% left, 800K/.test(l)), others.join('|'));
  assert.ok(lines.includes('2 helper processes (not shown in the chip):'), lines.join('|'));
  assert.ok(lines.some((l) => /^ {2}S.nnet, 77,000 tokens$/.test(l)) && lines.some((l) => /^ {2}Haiku, 12,000 tokens$/.test(l)), lines.join('|'));
});

t('hover: subagents of the shown chat written in the last 5 minutes, never in the chip', () => {
  reset(); four();
  const dir = path.join(projectDir, sid('1'), 'subagents');
  fs.mkdirSync(dir, { recursive: true });
  const agent = (name, tokens, ageSec) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, turn(tokens, MID, { isSidechain: true }) + '\n');
    const when = new Date(Date.now() - ageSec * 1000);
    fs.utimesSync(file, when, when);
  };
  agent('agent-aaa111.jsonl', 33000, 5);
  agent('agent-bbb222.jsonl', 44000, 3600);
  const view = windowOf(FOUR);
  focus('Alpha plan');
  const c = view();
  assert.match(c.text, /^Op.s 90% left, 900K$/);
  const lines = c.tooltip.split('\n');
  assert.ok(lines.includes('1 subagent of this chat, written in the last 5 minutes:'), lines.join('|'));
  assert.ok(lines.some((l) => /^ {2}S.nnet, 33,000 tokens$/.test(l)) && !/44,000/.test(c.tooltip), lines.join('|'));
  focus('Bravo fix');
  assert.ok(!/subagent/.test(view().tooltip), 'they belong to the first chat only');
  fs.rmSync(path.join(projectDir, sid('1')), { recursive: true });
});

t('a matched chat with no reply yet says so and borrows no other model', () => {
  reset(); four();
  chat(505, '5', { title: 'Echo new chat', model: BIG, tokens: 50000, age: 5 });
  const file = path.join(projectDir, sid('5') + '.jsonl');
  const head = JSON.stringify({ type: 'ai-title', aiTitle: 'Echo new chat' });
  fs.writeFileSync(file, [head, JSON.stringify({ type: 'user', message: { content: 'hi' } })].join(String.fromCharCode(10)) + String.fromCharCode(10));
  const view = windowOf({ ...FOUR, 505: 500 });
  focus('Echo new chat');
  const c = view();
  assert.ok(c, 'a chip is shown');
  assert.match(c.text, /no reply yet in this chat/, c.text);
  assert.ok(!/Op.s|S.nnet|Haiku|%|last active chat/.test(c.text), c.text);
  assert.match(c.tooltip, /matches this chat/);
  assert.match(c.tooltip, /no reply yet/);
  assert.ok(!/no chat tab in front matches/.test(c.tooltip));
  fs.writeFileSync(file, [head, turn(250000, MID)].join(String.fromCharCode(10)) + String.fromCharCode(10));
  assert.match(view().text, /^S.nnet 75% left, 750K$/, 'after its first reply: its own model and percent');
  focus('Nothing like it');
  assert.match(view().text, /· last active chat$/, 'no match keeps the labelled fallback');
});

const settle = () => new Promise((r) => setImmediate(r));
(async () => {
  try {
    reset(); four();
    chat(701, '7', { model: MID, tokens: 77000, age: 0 });
    const tree = { 500: 1, ...FOUR, 701: 501 };
    let calls = 0, clock = 1000000;
    const exec = (file, args, opts, cb) => { calls++; queueMicrotask(() => cb(null, JSON.stringify(Object.entries(tree).map(([p, q]) => ({ ProcessId: Number(p), ParentProcessId: q }))))); };
    const p = new wc.SystemProcs({ platform: 'win32', exec, now: () => clock, alive: (x) => x in tree });
    const resolver = new wc.WindowResolver({ hostPid: 500, procs: p, now: () => clock });
    const view = () => wc.windowChip({ hostPid: 500, sessionsDir, projectsRoot, procs: p, resolver, override: 1000000, showUsed: false });
    view(); await settle();
    for (let s = 0; s < 40; s++) { clock += 15000; focus(s % 2 ? 'Alpha plan' : 'Bravo fix'); assert.ok(view()); await settle(); }
    assert.strictEqual(calls, 1, 'focus changes start no process');
    editor.active = null; editor.tabs = [];
    assert.match(view().text, /60% left/, 'the helper stays a helper');
    delete tree[501]; // the chat that started the helper has gone; the helper does not become a chat
    assert.match(view().text, /60% left/);
    n++;
  } catch (e) { bad.push('steady state: ' + String(e.message).split('\n')[0]); }
  if (bad.length) { console.log(bad.join('\n')); console.log('chat focus: ' + bad.length + ' red, ' + n + ' passed'); process.exit(1); }
  console.log('chat focus: ' + n + ' passed');
})();
