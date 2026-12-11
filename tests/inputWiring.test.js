// A click in the strip reaches the provider: onMessage({cmd:'input'}) calls noteInput; menu and addon still work.
// Run: npm test (or node --test tests/inputWiring.test.js after npm run compile).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const { install, makeItem, makeView, wait } = require('./fakeVscode');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-input-'));
process.env.USERPROFILE = home;
process.env.HOME = home;
const fake = install();
const { start } = require('../out/core.js');
const { ApiRegistry } = require('../out/api.js');
const { StripViewProvider } = require('../out/stripView.js');

const opened = [];
after(() => { for (const o of opened) o.close(); });

test('onMessage: input reaches noteInput; menu, addon and unknown messages behave as before', async () => {
  let noted = 0, clicked = null;
  const orig = StripViewProvider.prototype.noteInput;
  StripViewProvider.prototype.noteInput = function () { noted++; };
  const registry = new ApiRegistry();
  registry.clickChip = (id) => { clicked = id; };
  const v = makeView();
  const core = start({ views: new Set([v.view]), panel: undefined }, { globalState: { get: (_k, d) => d, update: async () => {} } }, makeItem(), registry);
  opened.push({ close: () => { core.dispose(); registry.dispose(); } });
  try {
    core.onMessage({ cmd: 'input' });
    assert.strictEqual(noted, 1);
    core.onMessage({ cmd: 'addon', id: 'x' });
    assert.strictEqual(clicked, 'x');
    core.onMessage({ cmd: 'menu' });
    await wait(20);
    assert.strictEqual(fake.calls.picks.length, 1);
    core.onMessage({ cmd: 'nonsense' });
    core.onMessage(null);
    assert.strictEqual(noted, 1);
  } finally {
    StripViewProvider.prototype.noteInput = orig;
  }
});
