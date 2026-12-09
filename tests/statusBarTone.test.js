// Status-bar text and colour. Run: npm test (or node tests/statusBarTone.test.js after npm run compile).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const bar = require('../out/barText.js');
const data = require('../out/data.js');
const wc = require('../out/windowChat.js');
const gauges = require('../out/gauges.js');
let n = 0;
const t = (name, f) => { try { f(); n++; } catch (e) { e.message = name + ': ' + e.message; throw e; } };

const NAME = ['Op', 'us'].join('');
const now = Date.parse('2026-12-08T12:00:00Z');
const reading = (five, week, writtenAt = new Date(now - 60000).toISOString()) => data.settle({
  source: 'statusline', writtenAt, context: null,
  fiveHourPct: five, fiveHourResetsAt: new Date(now + 3 * 3600000).toISOString(),
  weeklyPct: week, weeklyResetsAt: new Date(now + 4 * 86400000).toISOString()
}, 30, now);

// A real chip for a chat with a given share LEFT, through the real chip code (1,000,000-token model, share left = 100 - used).
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'css-tone-'));
const sessionsDir = path.join(root, 'sessions'), projectsRoot = path.join(root, 'projects');
fs.mkdirSync(sessionsDir, { recursive: true }); fs.mkdirSync(path.join(projectsRoot, '-w'), { recursive: true });
function chip(leftPct, showUsed) {
  const tokens = Math.round(1000000 * (100 - leftPct) / 100);
  const sid = '11111111-1111-4111-8111-111111111111';
  const model = ['claude-', 'op', 'us-5-5[1m]'].join('');
  fs.writeFileSync(path.join(projectsRoot, '-w', sid + '.jsonl'), JSON.stringify({ type: 'assistant', message: { model, usage: { input_tokens: 10, cache_read_input_tokens: tokens - 10, cache_creation_input_tokens: 0, output_tokens: 5 } } }) + '\n');
  fs.writeFileSync(path.join(sessionsDir, '501.json'), JSON.stringify({ pid: 501, sessionId: sid, cwd: '/w' }));
  return wc.windowChip({ hostPid: 500, sessionsDir, projectsRoot, procs: { parent: (p) => ({ 500: 1, 501: 500 })[p] ?? null }, override: 0, showUsed });
}

for (const showUsed of [false, true]) {
  const tag = showUsed ? ' (show used)' : '';
  t('86% left is neutral' + tag, () => { const c = chip(86, showUsed); assert.strictEqual(bar.barTone(reading(23, 14), c.level), 'none'); });
  t('20% left is amber' + tag, () => { const c = chip(20, showUsed); assert.strictEqual(bar.barTone(reading(23, 14), c.level), 'warning'); });
  t('8% left is red' + tag, () => { const c = chip(8, showUsed); assert.strictEqual(bar.barTone(reading(23, 14), c.level), 'error'); });
}
t('edges: 25% left neutral, 10% left amber, 9% left red', () => {
  assert.strictEqual(bar.barTone(reading(10, 10), chip(25).level), 'none');
  assert.strictEqual(bar.barTone(reading(10, 10), chip(10).level), 'warning');
  assert.strictEqual(bar.barTone(reading(10, 10), chip(9).level), 'error');
});
t('no usage reading yet, chip at 86% left: neutral, not the amber of the missing reading', () => {
  assert.strictEqual(bar.barTone(data.settle(null, 30, now), chip(86).level), 'none');
});
t('no usage reading and no chip: amber (set up the status line)', () => {
  assert.strictEqual(bar.barTone(data.settle(null, 30, now), null), 'warning');
});
t('usage keeps its own colour: 85% used amber, 90% used red, chip neutral', () => {
  assert.strictEqual(bar.barTone(reading(85, 10), 'ok'), 'warning');
  assert.strictEqual(bar.barTone(reading(10, 90), 'ok'), 'error');
});
t('stale reading with a neutral chip: amber', () => {
  assert.strictEqual(bar.barTone(reading(10, 10, new Date(now - 3 * 3600000).toISOString()), 'ok'), 'warning');
});

// Text: usage first, then the chip.
t('usage numbers and chip both in the status-bar text, usage first', () => {
  const c = chip(86);
  const text = bar.barText(reading(23, 14), c.bar, now);
  assert.strictEqual(text, '5h 23% (resets 3h 0m) · WK 14% (resets 4d 0h) · ' + NAME + ' 86% left, 860K · last active chat'); // no chat tab here, so the chip says how it chose
  assert.ok(text.indexOf('5h') < text.indexOf('WK') && text.indexOf('WK') < text.indexOf('86% left'));
});
t('no usage reading: only the chip, no setup text', () => {
  assert.strictEqual(bar.barText(data.settle(null, 30, now), NAME + ' 86% left, 858K', now), NAME + ' 86% left, 858K');
});
t('no usage reading, no chip: set up', () => {
  assert.strictEqual(bar.barText(data.settle(null, 30, now), null, now), 'set up status line');
});

// Gauge colours per style, text rule and pace rule, at a low, a middle (61%) and a high value.
t('gauge colour per style at 20 / 61 / 95 percent used', () => {
  // text style: fixed limits on percent used (cls in the strip: 85 amber, 90 orange, 95 red)
  for (const [p, want] of [[20, 'ok'], [61, 'ok'], [95, 'crit']]) assert.strictEqual(gauges.paceClass(p, null), want, 'text/no reset ' + p);
  // bars and rings: pace. Same function for both styles, so a ring and a bar always agree.
  for (const [p, el, want] of [[20, 50, 'ok'], [61, 61, 'ok'], [61, 55, 'warn'], [61, 40, 'crit'], [95, 99, 'ok']])
    assert.strictEqual(gauges.paceClass(p, el), want, p + ' used, ' + el + ' elapsed');
  const g = { id: 'wk', label: 'WK', name: 'Weekly usage', pct: 61, elapsedPct: 40, reset: '', cls: gauges.paceClass(61, 40) };
  assert.match(gauges.gaugeHtml('rings', g), /g-fill crit/); assert.match(gauges.gaugeHtml('bars', g), /g-fill crit/);
});
console.log('statusBarTone: ' + n + ' passed');
