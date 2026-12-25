'use strict';

const { subtotal } = require('./cart');

/** What `items` cost with `percent` off (a whole number, 0 to 100), in cents. Gift cards keep their price. */
function applyCoupon(items, percent) {
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) throw new RangeError('percent must be a whole number from 0 to 100');
  const discounted = subtotal(items.filter((item) => item.type !== 'gift'));
  return subtotal(items) - Math.floor((discounted * percent) / 100);
}

module.exports = { applyCoupon };
