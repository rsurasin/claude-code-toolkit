'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { subtotal } = require('../cart');

test('subtotal counts every unit', () => {
  assert.strictEqual(subtotal([{ type: 'book', price: 1000, quantity: 2 }]), 2000);
});
