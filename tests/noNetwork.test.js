// The public strip reads only the status-line file and local transcripts: no login token, no network call.
// This test scans the compiled output and the status-line script, so the rule is a gate, not a promise.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const files = [];
for (const f of fs.readdirSync(path.join(root, 'out'))) if (f.endsWith('.js')) files.push(path.join(root, 'out', f));
files.push(path.join(root, 'bin', 'status-strip-statusline.js'));

// The patterns are written in pieces so that this file itself holds none of the strings it looks for
// (a plain text search of the repository for them must come back empty).
// openExternal of the usage page is a click that opens the user's browser; it is not a request made by the extension.
const j = (...p) => p.join('');
const banned = [
  new RegExp(j('api\\.anthro', 'pic\\.com')),
  new RegExp(j('\\.cred', 'entials\\.json')),
  new RegExp(j('access', 'Token')),
  new RegExp(j('https?\\.re', 'quest')),
  new RegExp(j('\\bfe', 'tch\\(')),
  new RegExp(j('require\\([\'"]ht', 'tps?[\'"]\\)')),
  new RegExp(j('XMLHttp', 'Request')),
  new RegExp(j('Web', 'Socket'))
];
let n = 0;
for (const f of files) {
  const text = fs.readFileSync(f, 'utf8');
  for (const re of banned) {
    assert.ok(!re.test(text), `${path.basename(f)} contains ${re}`);
    n++;
  }
}

// RED arm: the scan does see these strings when they are there.
assert.ok(banned.some((re) => re.test(j('fe', "tch('x')"))));
assert.ok(banned.some((re) => re.test(j("require('ht", "tps')"))));
assert.ok(banned.some((re) => re.test(j('{"access', 'Token":"x"}'))));
assert.ok(banned.some((re) => re.test(j('https://api.anthro', 'pic.com/x'))));
console.log(`noNetwork: ${files.length} files x ${banned.length} patterns clean (${n} checks)`);
