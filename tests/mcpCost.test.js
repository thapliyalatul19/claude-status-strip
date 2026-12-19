// 0.4.19: MCP token cost from Claude Code's /context, and the "Restart for x.y.z" check. Synthetic text and folders only.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test } = require('node:test');
const { parseContext, tokenNumber, fmtTokens, measure } = require('../out/mcpCost.js');
const { serverRows, summarize, mcpHover, costLine } = require('../out/mcp.js');
const { newer, newerInstalled, findNewerInstall } = require('../out/restartHint.js');

// Same shape as the /context markdown of Claude Code 2.1.295 (headings, category table, MCP Tools table); numbers made up.
const MD = [
  '## Context Usage', '', '**Tokens:** 60.3k / 1m (6%)', '', '### Estimated usage by category', '',
  '| Category | Tokens | Percentage |', '|----------|--------|------------|',
  '| System prompt | 2.4k | 0.2% |', '| MCP tools | 691 | 0.1% |', '| MCP server instructions | 1.4k | 0.1% |',
  '| MCP tools (deferred) | 149k | 14.9% |', '| Free space | 906.7k | 90.7% |', '',
  '### MCP Tools', '', '| Tool | Server | Tokens |', '|------|--------|--------|',
  '| mcp__alpha__one | alpha | 246 |', '| mcp__alpha__two | alpha | 1.2k |', '| mcp__beta_srv__x | beta_srv | 300 |',
  '| mcp__claude_ai_Docs__y | claude_ai_Docs | 151 |', '', '### Skills', '', '| Skill | Source | Tokens |', '|---|---|---|', '| mcp__not_a_tool | x | 99 |'
].join('\n');

test('token numbers as /context prints them', () => {
  assert.strictEqual(tokenNumber('1.4k'), 1400);
  assert.strictEqual(tokenNumber('691'), 691);
  assert.strictEqual(tokenNumber('~60'), 60);
  assert.strictEqual(tokenNumber('< 20'), 20);
  assert.strictEqual(tokenNumber('1.2m'), 1200000);
  assert.strictEqual(tokenNumber('n/a'), null);
  assert.strictEqual(fmtTokens(691), '691');
  assert.strictEqual(fmtTokens(2091), '2.1k');
  assert.strictEqual(fmtTokens(149000), '149k');
});

test('parse: up front vs on use, per server from the MCP Tools table only', () => {
  const c = parseContext(MD, 1000);
  assert.strictEqual(c.upfrontTokens, 691 + 1400);
  assert.strictEqual(c.deferredTokens, 149000);
  assert.strictEqual(c.deferred, true);
  assert.deepStrictEqual(c.servers.map((s) => [s.server, s.tools, s.definitionTokens]), [['alpha', 2, 1446], ['beta_srv', 1, 300], ['claude_ai_Docs', 1, 151]]);
  assert.strictEqual(parseContext('no table here'), null);
  const off = parseContext(MD.replace('| MCP tools (deferred) | 149k | 14.9% |\n', '').replace('| MCP tools | 691 |', '| MCP tools | 52k |'));
  assert.strictEqual(off.deferred, false);
  assert.strictEqual(off.upfrontTokens, 52000 + 1400);
  assert.match(costLine(off, off.at), /tool search is off, so every tool definition loads up front/);
});

test('rows and hover carry the cost; a server is matched by its tool-name form', () => {
  const conf = new Map([['beta.srv', [{ client: 'Claude Code', scope: 'user', file: 'f' }]], ['alpha', [{ client: 'Claude Code', scope: 'user', file: 'f' }]]]);
  const s = summarize(conf, new Map([['alpha', 5]]), 14, 1, false, 0);
  const cost = parseContext(MD, Date.now() - 3 * 3600000);
  const rows = serverRows(s, cost);
  assert.match(rows.find((r) => r.label === 'alpha').detail, /5 Claude Code calls in 14 days · 2 tools, 1\.4k tokens of definitions \(load only when one is used\)/);
  assert.match(rows.find((r) => r.label === 'beta.srv').detail, /1 tool, 300 tokens/);
  const h = mcpHover(s, cost);
  assert.match(h, /MCP can consume 2\.1k tokens at startup \(tool names and server instructions\); 149k more of tool definitions load only when a tool is used \(measured 3 h ago\)/);
  assert.doesNotMatch(mcpHover(s, null), /MCP takes/);
});

test('measure never throws and names the reason', async () => {
  const ok = await measure('.', async () => MD);
  assert.strictEqual(ok.cost.upfrontTokens, 2091);
  const bad = await measure('.', async () => { throw new Error('spawn claude ENOENT\nmore'); });
  assert.deepStrictEqual(bad, { cost: null, reason: 'spawn claude ENOENT' });
  const empty = await measure('.', async () => 'Unknown command');
  assert.strictEqual(empty.cost, null);
});

test('restart hint: a newer installed build of this extension, never an older one or another extension', () => {
  assert.ok(newer('0.4.19', '0.4.18'));
  assert.ok(newer('0.5.0', '0.4.99'));
  assert.ok(!newer('0.4.18', '0.4.18'));
  assert.ok(!newer('0.4.9', '0.4.18'));
  const id = 'pub.claude-status-strip';
  const names = ['pub.claude-status-strip-0.4.1', 'pub.claude-status-strip-0.4.18', 'pub.claude-status-strip-0.4.19', 'pub.claude-status-strip-0.4.14-universal', 'pub.claude-status-strip-next-9.9.9', 'other.claude-status-strip-9.9.9', 'pub.claude-status-strip-1.0.0-beta.1'];
  assert.strictEqual(newerInstalled(names, id, '0.4.18'), '0.4.19');
  assert.strictEqual(newerInstalled(names, id, '0.4.19'), null);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-restart-'));
  for (const v of ['0.4.18', '0.4.20']) { fs.mkdirSync(path.join(root, 'pub.claude-status-strip-' + v)); fs.writeFileSync(path.join(root, 'pub.claude-status-strip-' + v, 'package.json'), '{}'); }
  fs.mkdirSync(path.join(root, 'pub.claude-status-strip-0.4.21')); // half-installed: no package.json
  assert.strictEqual(findNewerInstall(path.join(root, 'pub.claude-status-strip-0.4.18'), id, '0.4.18'), '0.4.20');
  assert.strictEqual(findNewerInstall(undefined, id, '0.4.18'), null);
  assert.strictEqual(findNewerInstall(path.join(root, 'missing', 'x'), id, '0.4.18'), null);
});
