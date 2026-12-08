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
  assert.deepStrictEqual(ctx.windowFor({ ...input, windowSize: null }, 0), { size: 200000, source: 'model' });
  assert.deepStrictEqual(ctx.windowFor(null, 0), { size: 200000, source: 'model' });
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
  assert.match(chip.text, /^44% · 437K \/ 1M/);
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
  const chip = ctx.buildChip({ transcriptPath: 'x', modelId: 'claude-x', windowSize: null, usedPct: null }, turns(436854), 0);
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
  assert.match(chip.text, /~10 msgs left/);
});

t('pace ignores a drop (a /compact) and is null without growth', () => {
  assert.strictEqual(ctx.recentPace(turns(100000, 20000, 30000)), 10000);
  assert.strictEqual(ctx.recentPace(turns(5000)), null);
  assert.strictEqual(ctx.recentPace(turns(90000, 50000)), null);
  const chip = ctx.buildChip({ transcriptPath: 'x', modelId: 'm', windowSize: 200000, usedPct: null }, turns(5000), 0);
  assert.strictEqual(chip.messagesLeft, null);
  assert.match(chip.tooltip, /Not enough growth/);
});

t('no turns: no chip', () => {
  assert.strictEqual(ctx.buildChip(null, [], 0), null);
  assert.deepStrictEqual(ctx.readTurns(path.join(dir, 'missing.jsonl')), []);
  assert.deepStrictEqual(ctx.readTurns(path.join(dir, 'notes.txt')), []);
});

t('readTurns reads a real file and follows it as it grows; a huge file is read from the tail only', () => {
  const f = path.join(dir, 's.jsonl');
  fs.writeFileSync(f, turn(1, 100, 0) + '\n');
  assert.deepStrictEqual(ctx.readTurns(f).map((x) => x.tokens), [101]);
  fs.appendFileSync(f, turn(2, 300, 0) + '\n');
  assert.deepStrictEqual(ctx.readTurns(f).map((x) => x.tokens), [101, 302]);
  const big = path.join(dir, 'big.jsonl');
  const filler = JSON.stringify({ type: 'user', message: { content: 'x'.repeat(2000) } });
  const lines = [turn(9, 9, 9)];
  for (let i = 0; i < 600; i++) lines.push(filler);
  lines.push(turn(7, 700, 0));
  fs.writeFileSync(big, lines.join('\n') + '\n');
  assert.deepStrictEqual(ctx.readTurns(big).map((x) => x.tokens), [707]); // the first turn is outside the tail
});

t('status-line script records transcript path, model id, window size and percent', () => {
  const rec = sl.buildRecord({ transcript_path: '/p/s.jsonl', model: { id: 'claude-opus-5-5[1m]' }, context_window: { context_window_size: 1000000, used_percentage: 44 }, rate_limits: { five_hour: { used_percentage: 3, resets_at: 1800000000 } } }, Date.now());
  assert.deepStrictEqual(rec.context, { transcriptPath: '/p/s.jsonl', modelId: 'claude-opus-5-5[1m]', windowSize: 1000000, usedPct: 44 });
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

t('fmtTokens', () => {
  assert.strictEqual(ctx.fmtTokens(436854), '437K');
  assert.strictEqual(ctx.fmtTokens(1000000), '1M');
  assert.strictEqual(ctx.fmtTokens(950), '950');
});

console.log(`context: ${n}/${n} passed`);
