// Package B gate: the compiled extension and the status-line script reach NO network host at all, read no login file and load no http module.
// The one web address that may appear is claude.ai, and only as the argument of a click that opens the user's browser.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const files = fs.readdirSync(path.join(root, 'out')).filter((f) => f.endsWith('.js')).map((f) => path.join(root, 'out', f));
files.push(path.join(root, 'bin', 'status-strip-statusline.js'));
const code = (f) => fs.readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
const URL_RE = /\b(?:https?|wss?|ftp):\/\/([^\s/'"`)\\]+)/gi;
const j = (...p) => p.join('');
// The patterns are written in pieces so that this file itself holds none of the strings it looks for.
const banned = [
  new RegExp(j('\\bfe', 'tch\\(')),
  new RegExp(j('XMLHttp', 'Request')),
  new RegExp(j('Web', 'Socket')),
  new RegExp(j('require\\([\'"](?:net|tls|dgram|dns|http2|ht', 'tps?)[\'"]\\)')),
  new RegExp(j('api\\.anthro', 'pic')),
  new RegExp(j('\\.cred', 'entials')),
  new RegExp(j('oau', 'th/usage')),
  new RegExp(j('Author', 'ization')),
  new RegExp(j('Bea', 'rer'))
];
const hosts = new Set();
for (const f of files) {
  const text = code(f);
  const base = path.basename(f);
  for (const m of text.matchAll(URL_RE)) hosts.add(m[1]);
  for (const m of text.matchAll(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/g)) hosts.add(m[1]);
  if (/\blocalhost\b/i.test(text)) hosts.add('localhost');
  for (const re of banned) assert.ok(!re.test(text), `${base} contains ${re}`);
}
assert.deepStrictEqual([...hosts].filter((h) => h !== 'claude.ai'), [], 'a network host other than the browser-only claude.ai');
for (const f of files) {
  const text = code(f);
  for (const m of text.matchAll(/:\/\/claude\.ai/g)) {
    const line = text.slice(text.lastIndexOf('\n', m.index) + 1, text.indexOf('\n', m.index));
    assert.ok(/openExternal/.test(line), `claude.ai outside openExternal in ${path.basename(f)}`);
  }
}
// RED arms: the scan does see these when they are present
assert.strictEqual([...'x = "https://api.example.com/a"'.matchAll(URL_RE)].length, 1);
assert.ok(banned[3].test(j("require('ht", "tps')")));
assert.ok(banned[4].test(j('https://api.anthro', 'pic.com/x')));
assert.ok(banned[5].test(j('/home/you/.claude/.cred', 'entials.json')));
console.log(`hostScanB: ${files.length} files x ${banned.length} patterns clean; hosts found: ${[...hosts].join(', ') || 'none'}`);
