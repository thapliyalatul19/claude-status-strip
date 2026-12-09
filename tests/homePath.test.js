'use strict';
// Home path: a valid transcript under <home>\.claude\projects must give a context reading, also with spaces in the home path;
// one directly in the home folder (outside projects) must not.
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

function chatLine(tokens) {
  return JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: 'x', usage: { input_tokens: 1000, cache_read_input_tokens: tokens - 3000, cache_creation_input_tokens: 2000, output_tokens: 5 } } });
}
function fakeHome() {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'home path '));
  fs.mkdirSync(path.join(h, '.claude', 'projects', 'invented'), { recursive: true });
  return h;
}
// Runs readTurns in a child whose home folder is `h`, so the default PROJECTS_ROOT is the real default code path.
function readInChild(h, file) {
  const code = `const {readTurns}=require(${JSON.stringify(path.join(__dirname, '..', 'out', 'context.js'))});process.stdout.write(JSON.stringify(readTurns(${JSON.stringify(file)})));`;
  const env = Object.assign({}, process.env, { USERPROFILE: h, HOME: h });
  const r = spawnSync(process.execPath, ['-e', code], { env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('valid transcript under <home>/.claude/projects (home path with spaces) gives turns with the default root', () => {
  const h = fakeHome();
  const f = path.join(h, '.claude', 'projects', 'invented', 'session.jsonl');
  fs.writeFileSync(f, chatLine(437000) + '\n');
  assert.strictEqual(readInChild(h, f).length, 1);
});

test('transcript directly in the home folder (outside .claude/projects) is refused', () => {
  const h = fakeHome();
  const f = path.join(h, 'invented-session.jsonl');
  fs.writeFileSync(f, chatLine(437000) + '\n');
  assert.strictEqual(readInChild(h, f).length, 0);
});

test('short 8.3 spelling of a valid transcript path still gives turns', { skip: process.platform !== 'win32' }, () => {
  const h = fakeHome();
  const f = path.join(h, '.claude', 'projects', 'invented', 'session.jsonl');
  fs.writeFileSync(f, chatLine(437000) + '\n');
  const short = fs.realpathSync(f); // realpath.native on the long name; the short form is built by cmd
  const r = spawnSync('cmd', ['/c', `for %I in ("${f}") do @echo %~sI`], { encoding: 'utf8' });
  const s = (r.stdout || '').trim();
  assert.strictEqual(readInChild(h, s && fs.existsSync(s) ? s : short).length, 1);
});
