// 0.4.21: the MCP chip, list and hover lead with what to know or do. Synthetic servers and costs only.
'use strict';
const assert = require('assert');
const { test } = require('node:test');
const { advise } = require('../out/mcpAdvice.js');

const cc = (scope = 'user') => [{ client: 'Claude Code', scope, file: 'f' }];
const summary = (servers, partial = false) => ({ configured: servers.filter((s) => s.sources.length).length, seen: servers.filter((s) => s.calls > 0).length, days: 14, servers, filesRead: 1, partial, at: 0 });
const cost = { at: Date.now(), upfrontTokens: 2000, deferredTokens: 100000, deferred: true,
  servers: [{ server: 'alpha', tools: 30, definitionTokens: 60000 }, { server: 'beta_x', tools: 10, definitionTokens: 40000 }] };

test('all used: says all good first, with the per-chat cost in context', () => {
  const a = advise(summary([{ name: 'alpha', sources: cc(), calls: 120 }, { name: 'beta.x', sources: cc('local'), calls: 3 }]), cost);
  assert.strictEqual(a.action, false);
  assert.strictEqual(a.chipText, 'MCP: all good');
  assert.match(a.headline, /^All good: Claude Code called all 2 MCP servers you set up in the last 14 days\.$/);
  assert.match(a.hover, /take about 2\.0k tokens at the start of every chat, a small share\. Their full tools \(100k tokens\) load only when Claude uses one\./);
  const alpha = a.items.find((i) => /alpha/.test(i.label));
  assert.strictEqual(alpha.description, 'Used a lot · 120 times in 14 days');
  assert.match(alpha.detail, /all your projects\. Takes an estimated 1\.5k tokens at the start of every chat; its 30 tools \(60k tokens in full\) load only when Claude uses one\./);
  assert.match(a.items.find((i) => /beta\.x/.test(i.label)).detail, /this project only/);
  assert.ok(!a.items.some((i) => i.copy), 'nothing to copy when nothing is to do');
});

test('an unused server: the action, its saving and the exact command come first', () => {
  const a = advise(summary([{ name: 'alpha', sources: cc(), calls: 9 }, { name: 'beta.x', sources: cc('local'), calls: 0 }]), cost);
  assert.strictEqual(a.action, true);
  assert.strictEqual(a.chipText, 'MCP: 1 to review');
  assert.strictEqual(a.headline, 'Consider removing beta.x: Claude Code made no calls to it in the last 14 days.');
  assert.match(a.hover, /Estimated saving: about 500 tokens per chat\./);
  assert.strictEqual(a.items[0].label, '$(trash) Remove beta.x');
  assert.strictEqual(a.items[0].copy, 'claude mcp remove "beta.x" -s local');
  const list = a.items.slice(a.items.findIndex((i) => i.separator) + 1);
  assert.match(list[0].label, /circle-slash\) beta\.x/, 'the server to remove is listed first');
});

test('never says remove from a partial scan, and never for servers that only other clients use', () => {
  const p = advise(summary([{ name: 'alpha', sources: cc(), calls: 0 }], true), cost);
  assert.strictEqual(p.action, false);
  assert.strictEqual(p.chipText, 'MCP: checking');
  const other = advise(summary([{ name: 'z', sources: [{ client: 'Cursor', scope: 'user', file: 'f' }], calls: 0 }]), cost);
  assert.strictEqual(other.action, false);
  assert.match(other.items.find((i) => /z$/.test(i.label)).detail, /costs Claude chats nothing/);
});

test('tool search off is the first thing to fix', () => {
  const off = { ...cost, deferred: false, deferredTokens: 0, upfrontTokens: 52000 };
  const a = advise(summary([{ name: 'alpha', sources: cc(), calls: 0 }]), off);
  assert.strictEqual(a.chipText, 'MCP: high overhead');
  assert.match(a.headline, /^High MCP overhead: tool search is off/);
  assert.strictEqual(a.items[0].label, '$(lightbulb) Turn on tool search');
});

test('no raw jargon in the first line: no "deferred", no "definitions", no "configured"', () => {
  for (const s of [summary([{ name: 'alpha', sources: cc(), calls: 0 }]), summary([{ name: 'alpha', sources: cc(), calls: 2 }])]) {
    const a = advise(s, cost);
    assert.doesNotMatch(a.headline, /deferred|definition|configured|upfront/i);
  }
});
