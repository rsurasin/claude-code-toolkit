'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { totalWithCoupon } = require('../lib/cart');

test('takes the coupon off the total', () => {
  assert.strictEqual(totalWithCoupon([{ price: 1000, qty: 2 }], 10), 1800);
});

test('rejects a coupon over 100 percent', () => {
  assert.throws(() => totalWithCoupon([{ price: 1000, qty: 1 }], 150), RangeError);
});
