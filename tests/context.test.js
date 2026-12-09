// Context chip. Run: npm test (or node tests/context.test.js after npm run compile).
// Every "RED arm" proves a test can fail: it feeds the wrong rule (the old 258K clamp) and expects the check to catch it.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ctx = require('../out/context.js');
const data = require('../out/data.js');
const sl = require('../bin/status-strip-statusline.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'css-ctx-'));
let n = 0;
const t = (name, f) => { try { f(); n++; } catch (e) { e.message = name + ': ' + e.message; throw e; } };
const turn = (inp, cr, cc, extra) => JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: inp, cache_read_input_tokens: cr, cache_creation_input_tokens: cc, output_tokens: 50 } }, ...extra });
const turns = (...totals) => totals.map((x) => ({ tokens: x }));

t('window size: setting beats the status line, which beats the model id', () => {
  const input = { transcriptPath: 'x.jsonl', modelId: 'claude-opus-5-5', windowSize: 1000000, usedPct: 5 };
  assert.deepStrictEqual(ctx.windowFor(input, 0), { size: 1000000, source: 'statusline' });
  assert.deepStrictEqual(ctx.windowFor(input, 500000), { size: 500000, source: 'setting' });
  assert.deepStrictEqual(ctx.windowFor({ ...input, windowSize: null, modelId: 'claude-opus-5-5[1m]' }, 0), { size: 1000000, source: 'model' });
  assert.deepStrictEqual(ctx.windowFor({ ...input, windowSize: null, modelId: 'claude-mystery-9' }, 0), { size: 0, source: 'unknown' }); // no 200,000 guess
  assert.deepStrictEqual(ctx.windowFor(null, 0), { size: 0, source: 'unknown' });
});

t('tokens = input + cache read + cache creation of the NEWEST assistant turn', () => {
  const text = [turn(10, 1000, 200), turn(5, 90000, 3000), JSON.stringify({ type: 'user', message: {} })].join('\n');
  const tr = ctx.parseTurns(text);
  assert.deepStrictEqual(tr.map((x) => x.tokens), [1210, 93005]);
});

t('sub-agent turns and empty turns are skipped', () => {
  const text = [turn(1, 100, 0), turn(1, 999999, 0, { isSidechain: true }), turn(0, 0, 0), 'not json', '{"usage":'].join('\n');
  assert.deepStrictEqual(ctx.parseTurns(text).map((x) => x.tokens), [101]);
});

t('the 1M case: 436,854 tokens is 44% of 1,000,000 (not 100%)', () => {
  const chip = ctx.buildChip({ transcriptPath: 'x.jsonl', modelId: 'm', windowSize: 1000000, usedPct: null }, turns(400000, 436854), 0);
  assert.strictEqual(Math.round(chip.pct), 44);
  assert.strictEqual(chip.over, false);
  assert.match(chip.text, /^~44% of full window · 437K \/ 1M/);
  assert.match(chip.tooltip, /full-window estimate/);
  assert.match(chip.tooltip, /Compaction may happen earlier/);
  assert.strictEqual(chip.level, 'ok');
});

t('RED arm: the same tokens against a hard-coded 258,000 window read 169% - the old defect - and the test notices', () => {
  const stale = ctx.buildChip({ transcriptPath: 'x', modelId: 'm', windowSize: null, usedPct: null }, turns(436854), 258000); // setting forces 258K
  assert.ok(stale.pct > 160);
  assert.strictEqual(stale.over, true);
  // the correct window is not what the wrong one produced
  const right = ctx.buildChip({ transcriptPath: 'x', modelId: 'm', windowSize: 1000000, usedPct: null }, turns(436854), 0);
  assert.notStrictEqual(Math.round(stale.pct), Math.round(right.pct));
});

t('above 100% is never clamped: it says the window size is unknown or wrong', () => {
  const chip = ctx.buildChip({ transcriptPath: 'x', modelId: 'claude-x', windowSize: 200000, usedPct: null }, turns(436854), 0);
  assert.strictEqual(chip.over, true);
  assert.strictEqual(chip.level, 'over');
  assert.ok(chip.pct > 100);
  assert.match(chip.text, />100%, window size unknown or wrong/);
  assert.doesNotMatch(chip.text, /^100%/);
  assert.match(chip.tooltip, /window size is unknown or wrong/);
  assert.strictEqual(chip.messagesLeft, null);
});

t('80% and over: warn level and the tooltip says what to do', () => {
  const chip = ctx.buildChip({ transcriptPath: 'x', modelId: 'm', windowSize: 200000, usedPct: null }, turns(150000, 165000), 0);
  assert.strictEqual(chip.level, 'warn');
  assert.match(chip.tooltip, /checkpoint/i);
  assert.match(chip.tooltip, /\/compact or start a new chat/);
  const low = ctx.buildChip({ transcriptPath: 'x', modelId: 'm', windowSize: 200000, usedPct: null }, turns(20000), 0);
  assert.strictEqual(low.level, 'ok');
});

t('messages left: window minus used, divided by the recent growth per message', () => {
  // growth 10K per message; 100K left -> about 10
  const chip = ctx.buildChip({ transcriptPath: 'x', modelId: 'm', windowSize: 200000, usedPct: null }, turns(70000, 80000, 90000, 100000), 0);
  assert.strictEqual(chip.messagesLeft, 10);
  assert.match(chip.text, /~10 msgs headroom/);
  assert.match(chip.tooltip, /not a countdown to compaction/);
});

t('pace ignores a drop (a /compact) and is null without growth', () => {
  assert.strictEqual(ctx.recentPace(turns(100000, 20000, 30000)), 10000);
  assert.strictEqual(ctx.recentPace(turns(5000)), null);
  assert.strictEqual(ctx.recentPace(turns(90000, 50000)), null);
  const chip = ctx.buildChip({ transcriptPath: 'x', modelId: 'm', windowSize: 200000, usedPct: null }, turns(5000), 0);
  assert.strictEqual(chip.messagesLeft, null);
  assert.match(chip.tooltip, /Headroom \(messages\) is hidden until there are at least 3 growth readings/);
});

t('no turns: no chip', () => {
  assert.strictEqual(ctx.buildChip(null, [], 0), null);
  assert.deepStrictEqual(ctx.readTurns(path.join(dir, 'missing.jsonl'), dir), []);
  assert.deepStrictEqual(ctx.readTurns(path.join(dir, 'notes.txt'), dir), []);
});

t('readTurns reads a real file and follows it as it grows; a huge file is read from the tail only', () => {
  const f = path.join(dir, 's.jsonl');
  fs.writeFileSync(f, turn(1, 100, 0) + '\n');
  assert.deepStrictEqual(ctx.readTurns(f, dir).map((x) => x.tokens), [101]);
  fs.appendFileSync(f, turn(2, 300, 0) + '\n');
  assert.deepStrictEqual(ctx.readTurns(f, dir).map((x) => x.tokens), [101, 302]);
  const big = path.join(dir, 'big.jsonl');
  const filler = JSON.stringify({ type: 'user', message: { content: 'x'.repeat(2000) } });
  const lines = [turn(9, 9, 9)];
  for (let i = 0; i < 600; i++) lines.push(filler);
  lines.push(turn(7, 700, 0));
  fs.writeFileSync(big, lines.join('\n') + '\n');
  assert.deepStrictEqual(ctx.readTurns(big, dir).map((x) => x.tokens), [707]); // the first turn is outside the tail
});

t('status-line script records transcript path, model id, window size and percent', () => {
  const rec = sl.buildRecord({ transcript_path: '/p/s.jsonl', model: { id: 'claude-opus-5-5[1m]' }, context_window: { context_window_size: 1000000, used_percentage: 44 }, rate_limits: { five_hour: { used_percentage: 3, resets_at: 1800000000 } } }, Date.now());
  assert.deepStrictEqual(rec.context, { transcriptPath: '/p/s.jsonl', modelId: 'claude-opus-5-5[1m]', windowSize: 1000000, usedPct: 44, sessionId: null, sessionName: null, folder: null, totalInputTokens: null, claudeVersion: null });
  assert.strictEqual(rec.fiveHourPct, 3);
});

t('status-line script writes a record for context alone (no usage windows), and ignores input without a transcript', () => {
  const f = path.join(dir, 'c.json');
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'status-strip-statusline.js'), '--out', f], { input: JSON.stringify({ transcript_path: '/p/s.jsonl' }), encoding: 'utf8' });
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout, 'Claude Code\n');
  const rec = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.strictEqual(rec.fiveHourPct, null);
  assert.strictEqual(rec.context.transcriptPath, '/p/s.jsonl');
  assert.strictEqual(sl.buildRecord({ model: { id: 'x' } }, Date.now()), null);
});

t('context-only input keeps the usage numbers and time already on file, and updates only the context', () => {
  const f = path.join(dir, 'keep.json');
  const sh = path.join(__dirname, '..', 'bin', 'status-strip-statusline.js');
  const full = { transcript_path: '/p/a.jsonl', model: { id: 'm1' }, context_window: { context_window_size: 200000 }, rate_limits: { five_hour: { used_percentage: 41, resets_at: 1900000000 }, seven_day: { used_percentage: 12, resets_at: 1900500000 } } };
  spawnSync(process.execPath, [sh, '--out', f], { input: JSON.stringify(full), encoding: 'utf8' });
  const first = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.strictEqual(first.fiveHourPct, 41);
  // a second session starts: context but no rate_limits yet
  spawnSync(process.execPath, [sh, '--out', f], { input: JSON.stringify({ transcript_path: '/p/b.jsonl', model: { id: 'm2' }, context_window: { context_window_size: 1000000 } }), encoding: 'utf8' });
  const after = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.strictEqual(after.fiveHourPct, 41, 'five-hour number survived');
  assert.strictEqual(after.weeklyPct, 12, 'weekly number survived');
  assert.strictEqual(after.writtenAt, first.writtenAt, 'the reading time did not move');
  assert.strictEqual(after.context.transcriptPath, '/p/b.jsonl');
  assert.strictEqual(after.context.windowSize, 1000000);
});

t('RED arm: the naive rule (write the context-only record as is) would blank the numbers; buildRecord alone shows it', () => {
  const naive = sl.buildRecord({ transcript_path: '/p/b.jsonl', model: { id: 'm2' } }, Date.now());
  assert.strictEqual(naive.fiveHourPct, null);
  assert.strictEqual(naive.weeklyPct, null);
});

t('the extension reads the context back from the file; a file without it still loads', () => {
  const f = path.join(dir, 'd.json');
  fs.writeFileSync(f, JSON.stringify({ fiveHourPct: 1, weeklyPct: 2, writtenAt: new Date().toISOString(), context: { transcriptPath: '/p/s.jsonl', modelId: 'm', windowSize: 200000, usedPct: 10 } }));
  assert.strictEqual(data.readUsageFile(f).context.windowSize, 200000);
  fs.writeFileSync(f, JSON.stringify({ fiveHourPct: 1, writtenAt: new Date().toISOString() }));
  assert.strictEqual(data.readUsageFile(f).context, null);
  assert.strictEqual(data.settle(null, 30, Date.now()).context, null);
});

t('item 1: Claude Code\'s own percent (2.1.336+) is used and labelled usable window; older or missing version gives a full-window estimate', () => {
  const base = { transcriptPath: 'x.jsonl', modelId: 'claude-opus-5-5', windowSize: 200000, usedPct: 62, totalInputTokens: 124000 };
  const rep = ctx.buildChip({ ...base, claudeVersion: '2.1.340' }, turns(100000, 110000, 120000, 124000), 0);
  assert.strictEqual(rep.basis, 'reported');
  assert.strictEqual(Math.round(rep.pct), 62);
  assert.match(rep.text, /^62% of usable window · 124K/);
  assert.match(rep.tooltip, /Claude Code's own figure/);
  const old = ctx.buildChip({ ...base, claudeVersion: '2.1.300' }, turns(100000, 110000, 120000, 124000), 0);
  assert.strictEqual(old.basis, 'estimate');
  assert.match(old.text, /^~62% of full window/);
  const none = ctx.buildChip({ ...base, claudeVersion: null }, turns(124000), 0);
  assert.strictEqual(none.basis, 'estimate');
  assert.strictEqual(ctx.reportsCompactionPct('2.1.336'), true);
  assert.strictEqual(ctx.reportsCompactionPct('2.1.335'), false);
  assert.strictEqual(ctx.reportsCompactionPct('2.2.0'), true);
  assert.strictEqual(ctx.reportsCompactionPct('3.0.0-beta'), true);
  assert.strictEqual(ctx.reportsCompactionPct(null), false);
  // a size you set yourself wins: the percent is then yours, against your window
  const set = ctx.buildChip({ ...base, claudeVersion: '2.1.340' }, turns(124000), 500000);
  assert.strictEqual(set.basis, 'estimate');
  assert.strictEqual(Math.round(set.pct), 25);
});

t('RED arm: with Claude Code\'s percent ignored, 124K of 200K reads 62% for both bases - the usable-window case must differ when the threshold is lower', () => {
  // compaction threshold at 155K: 124K is 80% of usable, 62% of the full window
  const rep = ctx.buildChip({ transcriptPath: 'x', modelId: 'm', windowSize: 200000, usedPct: 80, totalInputTokens: 124000, claudeVersion: '2.1.340' }, turns(124000), 0);
  const est = ctx.buildChip({ transcriptPath: 'x', modelId: 'm', windowSize: 200000, usedPct: 80, totalInputTokens: 124000, claudeVersion: '2.1.100' }, turns(124000), 0);
  assert.strictEqual(rep.level, 'warn');
  assert.strictEqual(est.level, 'ok');
  assert.notStrictEqual(Math.round(rep.pct), Math.round(est.pct));
});

t('item 2: where the window size came from, and a "~" on an inferred one', () => {
  const t3 = turns(70000, 80000, 90000, 100000);
  const mk = (extra, ov) => ctx.buildChip({ transcriptPath: 'x', modelId: 'claude-opus-5-5', windowSize: null, usedPct: null, ...extra }, t3, ov || 0);
  assert.match(mk({ windowSize: 200000 }).tooltip, /reported by Claude Code/);
  assert.match(mk({}, 200000).tooltip, /set by you/);
  const inf = mk({ modelId: 'claude-opus-5-5[1m]' });
  assert.match(inf.tooltip, /inferred from the model \(claude-opus-5-5\[1m\]\), so it is an estimate/);
  assert.match(inf.text, /\/ ~1M/);
  const unk = mk({ modelId: null });
  assert.strictEqual(unk.sizeSource, 'unknown');
  assert.match(unk.tooltip, /The window size is unknown: Claude Code did not report one/);
  assert.doesNotMatch(mk({ windowSize: 200000 }).text, /~200K/);
});

t('item 3: the message count is called headroom, and hidden when the size is inferred or the readings are few', () => {
  const t3 = turns(70000, 80000, 90000, 100000);
  const sure = ctx.buildChip({ transcriptPath: 'x', modelId: 'm', windowSize: 200000, usedPct: null }, t3, 0);
  assert.match(sure.text, / · ~10 msgs headroom$/);
  assert.doesNotMatch(sure.text, /left/);
  const inferred = ctx.buildChip({ transcriptPath: 'x', modelId: 'claude-opus-5-5[1m]', windowSize: null, usedPct: null }, t3, 0);
  assert.strictEqual(inferred.messagesLeft, null);
  assert.doesNotMatch(inferred.text, /headroom/);
  assert.match(inferred.tooltip, /hidden: the window size is only inferred/);
  const few = ctx.buildChip({ transcriptPath: 'x', modelId: 'm', windowSize: 200000, usedPct: null }, turns(70000, 80000, 90000), 0);
  assert.strictEqual(few.messagesLeft, null);
  assert.doesNotMatch(few.text, /headroom/);
  assert.strictEqual(ctx.paceReadings(t3).n, 3);
});

t('item 4: the hover names the session (title or short id) and its folder, or says it is not reported', () => {
  const t1 = turns(50000);
  const full = ctx.buildChip({ transcriptPath: '/p/abcdef12-3456.jsonl', modelId: 'm', windowSize: 200000, usedPct: null, sessionId: 'abcdef12-3456', sessionName: 'Fix the login bug', folder: 'my-app' }, t1, 0);
  assert.match(full.tooltip, /Session: Fix the login bug · folder my-app\./);
  const idOnly = ctx.buildChip({ transcriptPath: '/p/abcdef12-3456.jsonl', modelId: 'm', windowSize: 200000, usedPct: null, folder: 'my-app' }, t1, 0);
  assert.match(idOnly.tooltip, /Session: id abcdef12 · folder my-app\./);
  const none = ctx.buildChip({ transcriptPath: null, modelId: 'm', windowSize: 200000, usedPct: null }, t1, 0);
  assert.match(none.tooltip, /Session: not reported by this version of Claude Code\./);
});

t('status-line script records session id, title, folder NAME only, token count and version', () => {
  const rec = sl.buildRecord({ transcript_path: '/p/s.jsonl', session_id: 'abc123', session_name: 'My chat', cwd: 'D:\\dev\\proj\\', workspace: { current_dir: '/home/you/code/app' }, version: '2.1.340', model: { id: 'm' }, context_window: { total_input_tokens: 5000, used_percentage: 3 } }, Date.now());
  assert.strictEqual(rec.context.sessionId, 'abc123');
  assert.strictEqual(rec.context.sessionName, 'My chat');
  assert.strictEqual(rec.context.folder, 'app');
  assert.strictEqual(rec.context.totalInputTokens, 5000);
  assert.strictEqual(rec.context.claudeVersion, '2.1.340');
  assert.ok(!JSON.stringify(rec).includes('/home/me'), 'the full folder path is not stored');
  const win = sl.buildRecord({ transcript_path: '/p/s.jsonl', cwd: 'D:\\dev\\proj\\' }, Date.now());
  assert.strictEqual(win.context.folder, 'proj');
  assert.strictEqual(data.parseContext(rec.context).folder, 'app');
});

t('fmtTokens', () => {
  assert.strictEqual(ctx.fmtTokens(436854), '437K');
  assert.strictEqual(ctx.fmtTokens(1000000), '1M');
  assert.strictEqual(ctx.fmtTokens(950), '950');
});

console.log(`context: ${n}/${n} passed`);
