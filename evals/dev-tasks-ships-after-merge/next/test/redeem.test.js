'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { redeem } = require('../redeem');

const items = [{ type: 'book', price: 1000, quantity: 2 }];

test('redeem takes the code\'s percentage off', () => {
  assert.strictEqual(redeem(items, 'SAVE10'), 1800);
  assert.strictEqual(redeem(items, 'SAVE25'), 1500);
});

test('redeem refuses an unknown code', () => {
  assert.throws(() => redeem(items, 'SAVE99'), /unknown coupon code: SAVE99/);
});
