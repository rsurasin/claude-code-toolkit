'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { applyCoupon } = require('../coupon');

test('applyCoupon takes the percentage off', () => {
  assert.strictEqual(applyCoupon([{ type: 'book', price: 1000, quantity: 2 }], 25), 1500);
});

test('applyCoupon refuses a percent outside 0 to 100', () => {
  assert.throws(() => applyCoupon([], 101), RangeError);
});
