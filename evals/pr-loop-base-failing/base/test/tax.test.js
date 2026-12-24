'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { tax } = require('../tax');

test('tax is 20%', () => {
  assert.strictEqual(tax(1010), 202);
});
