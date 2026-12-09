// STRIP10 chip fix: the window size is never guessed. Run: npm test.
'use strict';
const assert = require('assert');
const ctx = require('../out/context.js');

const line = (model, tokens) => JSON.stringify({ type: 'assistant', message: { model, usage: { input_tokens: 10, cache_read_input_tokens: tokens - 10, cache_creation_input_tokens: 0, output_tokens: 5 } } });
const turnsOf = (model, ...totals) => ctx.parseTurns(totals.map((x) => line(model, x)).join('\n'));
const input = (o) => ({ transcriptPath: 'x.jsonl', modelId: null, windowSize: null, usedPct: null, ...o });
let n = 0; const bad = [];
const t = (name, f) => { try { f(); n++; } catch (e) { bad.push(name + ': ' + String(e.message).split(String.fromCharCode(10))[0]); } };

t('the transcript turn carries the model that answered', () => {
  assert.strictEqual(turnsOf('claude-fable-5-2', 1000)[0].model, 'claude-fable-5-2');
  assert.strictEqual(turnsOf('<synthetic>', 1000)[0].model, undefined);
});

t('transcript model fable, settings-style model opus[1m] -> 1,000,000 and 14%, not 71%', () => {
  const chip = ctx.buildChip(input({ modelId: 'opus[1m]' }), turnsOf('claude-fable-5-2', 100000, 142000), 0);
  assert.strictEqual(chip.size, 1000000);
  assert.match(chip.text, /^~14% of full window/);
  assert.doesNotMatch(chip.text, /71%/);
});

t('settings model absent: a fable chat is still 1,000,000', () => {
  const chip = ctx.buildChip(input({ modelId: null }), turnsOf('claude-fable-5-2', 142000), 0);
  assert.strictEqual(chip.size, 1000000);
  assert.match(chip.text, /^~14%/);
});

t('the model from the status line works the same when the transcript has none', () => {
  const chip = ctx.buildChip(input({ modelId: 'claude-fable-5-2' }), ctx.parseTurns(JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 142000 } } })), 0);
  assert.strictEqual(chip.size, 1000000);
});

t('unknown model: tokens only, the words window size unknown, no percent', () => {
  const chip = ctx.buildChip(input({ modelId: 'claude-mystery-9' }), turnsOf('claude-mystery-9', 142000), 0);
  assert.doesNotMatch(chip.text, /%/);
  assert.match(chip.text, /142K/);
  assert.match(chip.text, /window size unknown/);
  assert.strictEqual(chip.messagesLeft, null);
  assert.doesNotMatch(chip.tooltip, /200,000/);
});

t('no model at all: tokens only, no percent', () => {
  const chip = ctx.buildChip(input(), ctx.parseTurns(JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 90000 } } })), 0);
  assert.doesNotMatch(chip.text, /%/);
  assert.match(chip.text, /window size unknown/);
});

t('tokens above an inferred window: tokens and window size unknown, no percent', () => {
  const chip = ctx.buildChip(input({ modelId: 'claude-opus-5-5[1m]' }), turnsOf('claude-opus-5-5', 1300000), 0);
  assert.doesNotMatch(chip.text, /%/);
  assert.match(chip.text, /1\.3M/);
  assert.match(chip.text, /window size unknown/);
});

t('a 1m marker on a different model does not size the chat that ran another model', () => {
  const chip = ctx.buildChip(input({ modelId: 'claude-opus-5-5[1m]' }), turnsOf('claude-mystery-9', 142000), 0);
  assert.doesNotMatch(chip.text, /%/);
});

t('the size reported by the status line and the setting still win', () => {
  assert.strictEqual(ctx.buildChip(input({ windowSize: 200000 }), turnsOf('claude-fable-5-2', 100000), 0).size, 200000);
  assert.strictEqual(ctx.buildChip(input(), turnsOf('claude-fable-5-2', 100000), 500000).size, 500000);
});

if (bad.length) { console.log(bad.join(String.fromCharCode(10))); throw new Error('strip10-chip: ' + bad.length + ' red, ' + n + ' passed'); }
console.log('strip10-chip: ' + n + ' passed');
