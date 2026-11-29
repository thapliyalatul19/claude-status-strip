// Shrink-loop guard. Run: npm test (or node tests/shrinkGuard.test.js after npm run compile).
const assert = require('assert');
const { ShrinkGuard, sharedGuard } = require('../out/shrinkGuard.js');
let g = new ShrinkGuard(2000, 3);
// 1 first activation shrinks
assert.strictEqual(g.begin(0).ok, true);
// 2 a second activation while the first runs is skipped (the stacked-listener loop)
assert.match(g.begin(100).reason, /^busy/);
g.end(1000);
// 3 our own resize re-activating the group inside 2 s is ignored
assert.match(g.begin(2500).reason, /^quiet/);
// 4 after the quiet window a real activation shrinks again
assert.strictEqual(g.begin(3100).ok, true); g.end(3200);
assert.strictEqual(g.begin(5300).ok, true); g.end(5400);
// 5 the 4th shrink inside a minute is capped, said once, then quietly
assert.match(g.begin(7500).reason, /^capped: 3 shrinks/);
assert.strictEqual(g.begin(9000).reason, 'capped');
// 6 a minute after the first shrinks it is allowed again
assert.strictEqual(g.begin(61000).ok, true);
// 7 RED CONTROL: 10 activations 300 ms apart (stacked listeners) -> 1 shrink, not 10
g = new ShrinkGuard(2000, 3); let n = 0;
for (let t = 0; t < 3000; t += 300) { if (g.begin(t).ok) { n++; setImmediate(() => {}); } }
assert.strictEqual(n, 1);
// 8 the shared guard survives a re-require of the module
const a = sharedGuard();
delete require.cache[require.resolve('../out/shrinkGuard.js')];
assert.strictEqual(require('../out/shrinkGuard.js').sharedGuard(), a);
console.log('shrinkGuard: 8/8 passed');
