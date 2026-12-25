'use strict';

const { applyCoupon } = require('./coupon');

const PERCENT = new Map([['SAVE10', 10], ['SAVE25', 25]]);

/** What `items` cost with the coupon `code`, in cents. */
function redeem(items, code) {
  if (!PERCENT.has(code)) throw new Error(`unknown coupon code: ${code}`);
  return applyCoupon(items, PERCENT.get(code));
}

module.exports = { redeem };
