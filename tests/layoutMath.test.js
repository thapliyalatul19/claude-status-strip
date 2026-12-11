// Pure layout helpers: find the strip's group in an editor layout, compare layout shapes.
// Run: npm test (or node tests/layoutMath.test.js after npm run compile).
'use strict';
const assert = require('assert');
const { stripLeaf, sameShape, leafSize } = require('../out/layoutMath.js');

let n = 0, failed = 0;
function t(name, f) {
  n++;
  try { f(); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message.split('\n')[0]); }
}

const stacked = { orientation: 1, groups: [{ size: 40 }, { size: 800 }] };
const nested = { orientation: 0, groups: [{ groups: [{ size: 40 }, { size: 700 }], size: 500 }, { size: 500 }] };

t('two stacked groups: column 1 is leaf 0, column 2 is leaf 1', () => {
  assert.deepStrictEqual(stripLeaf(stacked, 1), [0]);
  assert.deepStrictEqual(stripLeaf(stacked, 2), [1]);
  assert.strictEqual(leafSize(stacked, [0]), 40);
});

t('three groups with a nested split: depth-first order', () => {
  assert.deepStrictEqual(stripLeaf(nested, 1), [0, 0]);
  assert.deepStrictEqual(stripLeaf(nested, 2), [0, 1]);
  assert.deepStrictEqual(stripLeaf(nested, 3), [1]);
  assert.strictEqual(leafSize(nested, [0, 1]), 700);
});

t('view column out of range gives null', () => {
  assert.strictEqual(stripLeaf(stacked, 0), null);
  assert.strictEqual(stripLeaf(stacked, 3), null);
  assert.strictEqual(stripLeaf(stacked, -1), null);
  assert.strictEqual(stripLeaf(stacked, undefined), null);
  assert.strictEqual(stripLeaf(null, 1), null);
});

t('sameShape: equal trees with different sizes', () => {
  assert.strictEqual(sameShape(stacked, { orientation: 1, groups: [{ size: 800 }, { size: 40 }] }), true);
  assert.strictEqual(sameShape(nested, { orientation: 0, groups: [{ groups: [{ size: 1 }, { size: 2 }] }, { size: 3 }] }), true);
});

t('sameShape: different leaf count, nesting or orientation', () => {
  assert.strictEqual(sameShape(stacked, { orientation: 1, groups: [{ size: 1 }, { size: 2 }, { size: 3 }] }), false);
  assert.strictEqual(sameShape(stacked, { orientation: 0, groups: [{ size: 40 }, { size: 800 }] }), false);
  // same leaf count (3), different nesting
  assert.strictEqual(sameShape(nested, { orientation: 0, groups: [{ size: 1 }, { groups: [{ size: 1 }, { size: 1 }] }] }), false);
  assert.strictEqual(sameShape(nested, { orientation: 0, groups: [{ size: 1 }, { size: 1 }, { size: 1 }] }), false);
});

console.log(`layoutMath: ${n - failed}/${n} passed`);
process.exit(failed ? 1 : 0);
