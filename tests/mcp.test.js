// MCP line (0.4.18): configured names per client, Claude Code calls from chat files, the joined summary.
// Synthetic home and chat files only.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test } = require('node:test');
const { CallScanner, codexNames, configuredServers, countCalls, mcpLine, mcpHover, parseJsonc, serverRows, summarize, toolPrefixName } = require('../out/mcp.js');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-mcp-'));
const home = path.join(root, 'home');
const proj = path.join(root, 'proj');
const w = (p, text) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const SECRET = ['tok', 'en-', 'value-', 'never-shown'].join('');

w(path.join(home, '.claude.json'), JSON.stringify({
  mcpServers: { github: { command: 'x', env: { TOKEN: SECRET } } },
  projects: { [proj]: { mcpServers: { 'local-db': { command: 'y' } } }, [path.join(root, 'other')]: { mcpServers: { elsewhere: {} } } }
}));
w(path.join(proj, '.mcp.json'), JSON.stringify({ mcpServers: { 'home.assistant': { url: 'https://example.invalid/?key=' + SECRET } } }));
w(path.join(home, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { github: {}, figma: { headers: { Authorization: SECRET } } } }));
w(path.join(proj, '.vscode', 'mcp.json'), '{\n // comment\n "servers": { "playwright": { "command": "npx" }, },\n}');
w(path.join(home, '.codex', 'config.toml'), '[mcp_servers.docs]\ncommand = "d"\n[mcp_servers."my server"]\nurl = "u"\n[other]\n');

const call = (server, tool) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: `mcp__${server}__${tool}`, input: { q: 'hello' } }] } }) + '\n';
const chat = path.join(home, '.claude', 'projects', 'p1', 'a.jsonl');
w(chat, call('github', 'list_issues') + call('github', 'get_issue') + call('home_assistant', 'get_state') + call('claude_ai_Gmail', 'search') +
  JSON.stringify({ type: 'user', message: { content: 'please call mcp__fake__tool for me' } }) + '\n');
const old = path.join(home, '.claude', 'projects', 'p1', 'old.jsonl');
w(old, call('elsewhere', 'x'));
const t40 = (Date.now() - 40 * 86400000) / 1000;
fs.utimesSync(old, t40, t40);

test('configured: names and where they came from, nothing else', () => {
  const m = configuredServers({ home, folders: [proj], appData: null });
  assert.deepStrictEqual([...m.keys()].sort(), ['docs', 'figma', 'github', 'home.assistant', 'local-db', 'my server', 'playwright']);
  assert.deepStrictEqual(m.get('github').map((s) => s.client + ':' + s.scope).sort(), ['Claude Code:user', 'Cursor:user']);
  assert.strictEqual(m.get('local-db')[0].scope, 'local');
  assert.ok(!m.has('elsewhere'), 'a different project\'s local servers are not this window\'s');
  assert.ok(!JSON.stringify([...m]).includes(SECRET), 'no env, header or URL value is kept');
});

test('CLI agent table names and JSON with comments', () => {
  assert.deepStrictEqual(codexNames('[mcp_servers.a]\n [ mcp_servers."b c" ]\n[mcp_servers]\n[x.mcp_servers.z]\n'), ['a', 'b c']);
  assert.deepStrictEqual(parseJsonc('{"a": "// not a comment", /* c */ "b": [1,],}'), { a: '// not a comment', b: [1] });
});

test('calls: only tool_use names count, message text that mentions a tool does not', () => {
  const m = countCalls(fs.readFileSync(chat, 'utf8'));
  assert.deepStrictEqual(Object.fromEntries(m), { github: 2, home_assistant: 1, claude_ai_Gmail: 1 });
  assert.strictEqual(toolPrefixName('home.assistant'), 'home_assistant');
});

test('scanner: window in days, then reads only what was added', async () => {
  const s = new CallScanner(path.join(home, '.claude', 'projects'));
  let r = await s.scan({ days: 14, maxBytes: 1e9, maxFiles: 100 });
  assert.deepStrictEqual(Object.fromEntries(r.calls), { github: 2, home_assistant: 1, claude_ai_Gmail: 1 });
  assert.strictEqual(r.filesRead, 1);
  r = await s.scan({ days: 14, maxBytes: 1e9, maxFiles: 100 });
  assert.strictEqual(r.filesRead, 0, 'an unchanged file is not read again');
  fs.appendFileSync(chat, call('github', 'x'));
  r = await s.scan({ days: 14, maxBytes: 1e9, maxFiles: 100 });
  assert.strictEqual(r.calls.get('github'), 3, 'the appended call is added to the earlier count');
  r = await new CallScanner(path.join(home, '.claude', 'projects')).scan({ days: 60, maxBytes: 1e9, maxFiles: 100 });
  assert.strictEqual(r.calls.get('elsewhere'), 1, 'a wider window reaches the older file');
  r = await new CallScanner(path.join(home, '.claude', 'projects')).scan({ days: 60, maxBytes: 1e9, maxFiles: 1 });
  assert.strictEqual(r.partial, true, 'a limit cut is reported');
  r = await new CallScanner(path.join(root, 'missing')).scan();
  assert.strictEqual(r.calls.size, 0);
});

test('summary and texts: configured vs seen, unmatched calls labelled, other clients unknown, no claims', async () => {
  const conf = configuredServers({ home, folders: [proj], appData: null });
  const r = await new CallScanner(path.join(home, '.claude', 'projects')).scan({ days: 14, maxBytes: 1e9, maxFiles: 100 });
  const s = summarize(conf, r.calls, 14, r.filesRead, r.partial, Date.now());
  assert.strictEqual(s.configured, 7);
  assert.strictEqual(s.seen, 3);
  assert.strictEqual(mcpLine(s), 'MCP: 7 configured / 3 seen');
  const rows = serverRows(s);
  const gmail = rows.find((x) => x.label === 'claude_ai_Gmail');
  assert.match(gmail.description, /in no config file/);
  assert.match(mcpHover(s), /1 of the seen servers are in no config file/);
  const figma = rows.find((x) => x.label === 'figma');
  assert.match(figma.detail, /use in Cursor: unknown/);
  const ha = rows.find((x) => x.label === 'home.assistant');
  assert.match(ha.detail, /1 Claude Code call in 14 days/);
  const hover = mcpHover(s);
  assert.match(hover, /Not seen does not mean unused/);
  assert.ok(!/token|unused servers|safe to remove\b(?! )/i.test(hover.replace('Not seen does not mean unused or safe to remove', '')), 'no token or unused claims');
});

test('0.4.24: calls are dated by their own line, so an old call in a recently touched file is not counted', async () => {
  const { countCallsByDay } = require('../out/mcp.js');
  const day = (n) => new Date(Date.now() - n * 86400000).toISOString();
  const line = (server, ts) => JSON.stringify({ type: 'assistant', timestamp: ts, message: { content: [{ type: 'tool_use', id: 't', name: `mcp__${server}__x`, input: {} }] } }) + '\n';
  const byDay = countCallsByDay(line('a', day(1)) + line('a', day(30)) + JSON.stringify({ message: { content: [{ type: 'tool_use', name: 'mcp__b__y' }] } }) + '\n');
  assert.strictEqual([...byDay.get('a').values()].reduce((x, y) => x + y, 0), 2);
  assert.deepStrictEqual([...byDay.get('b').keys()], ['?'], 'a line with no time is kept as undated');
  const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-mcp-days-'));
  const f = path.join(root2, 'p', 'c.jsonl');
  w(f, line('fresh', day(2)) + line('stale', day(40)) + line('stale', day(39)));
  const r = await new CallScanner(root2).scan({ days: 14, maxBytes: 1e9, maxFiles: 100 });
  assert.strictEqual(r.calls.get('fresh'), 1);
  assert.strictEqual(r.calls.get('stale'), undefined, 'calls older than the window are not counted though the file is recent');
});
