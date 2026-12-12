// Pure layout helpers: find the strip's group in an editor layout, compare layout shapes.
// Run: npm test (or node tests/layoutMath.test.js after npm run compile).
'use strict';
const assert = require('assert');
const { stripLeaf, sameShape, leafSize, isSmall, siblingSum, growLeaf } = require('../out/layoutMath.js');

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

t('isSmall: under half of the split only; false when a size is missing', () => {
  assert.strictEqual(isSmall({ orientation: 1, groups: [{ size: 44 }, { size: 800 }] }, [0]), true);
  assert.strictEqual(isSmall({ orientation: 1, groups: [{ size: 823 }, { size: 38 }] }, [0]), false);
  assert.strictEqual(isSmall({ orientation: 1, groups: [{ size: 44 }, {}] }, [0]), false);
  assert.strictEqual(isSmall({ orientation: 1, groups: [{}, { size: 800 }] }, [0]), false);
  assert.strictEqual(siblingSum({ orientation: 1, groups: [{ size: 44 }, {}] }, [0]), undefined);
  assert.strictEqual(siblingSum(stacked, [0]), 800);
});

t('growLeaf: strip first and strip last move exactly 6 px, input unchanged', () => {
  const a = { orientation: 1, groups: [{ size: 35 }, { size: 800 }] };
  const ga = growLeaf(a, [0], 6);
  assert.deepStrictEqual(ga, { orientation: 1, groups: [{ size: 41 }, { size: 794 }] });
  assert.notStrictEqual(ga, a);
  assert.deepStrictEqual(a, { orientation: 1, groups: [{ size: 35 }, { size: 800 }] });
  const b = { orientation: 1, groups: [{ size: 800 }, { size: 35 }] };
  assert.deepStrictEqual(growLeaf(b, [1], 6), { orientation: 1, groups: [{ size: 794 }, { size: 41 }] });
  assert.deepStrictEqual(b, { orientation: 1, groups: [{ size: 800 }, { size: 35 }] });
});

t('growLeaf: a nested split touches only the strip parent', () => {
  const l = { orientation: 0, groups: [{ groups: [{ size: 40 }, { size: 700 }], size: 500 }, { size: 500 }] };
  const g = growLeaf(l, [0, 0], 6);
  assert.deepStrictEqual(g, { orientation: 0, groups: [{ groups: [{ size: 46 }, { size: 694 }], size: 500 }, { size: 500 }] });
  assert.deepStrictEqual(l.groups[0].groups, [{ size: 40 }, { size: 700 }]);
});

t('growLeaf: null when the sibling is smaller than px, a size is missing, or there is no sibling', () => {
  assert.strictEqual(growLeaf({ orientation: 1, groups: [{ size: 35 }, { size: 5 }] }, [0], 6), null);
  assert.strictEqual(growLeaf({ orientation: 1, groups: [{ size: 35 }, {}] }, [0], 6), null);
  assert.strictEqual(growLeaf({ orientation: 1, groups: [{ size: 35 }] }, [0], 6), null);
});

console.log(`layoutMath: ${n - failed}/${n} passed`);
process.exit(failed ? 1 : 0);
