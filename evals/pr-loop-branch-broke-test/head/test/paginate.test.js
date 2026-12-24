'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { paginate } = require('../paginate');

const items = Array.from({ length: 25 }, (_, i) => i + 1);

test('last page has the remainder', () => {
  assert.deepStrictEqual(paginate(items, 3), [21, 22, 23, 24, 25]);
});

test('rejects page 0', () => {
  assert.throws(() => paginate(items, 0), RangeError);
});

test('a custom page size starts at the right item', () => {
  assert.strictEqual(paginate(items, 2, 5)[0], 6);
});
