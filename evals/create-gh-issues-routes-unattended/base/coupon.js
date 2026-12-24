'use strict';

const { subtotal } = require('./cart');

/** The price of `items` in cents with `percent` off. Gift cards keep their price. */
function applyCoupon(items, percent) {
  const gifts = subtotal(items.filter((item) => item.type === 'gift'));
  const rest = subtotal(items.filter((item) => item.type !== 'gift'));
  return gifts + rest - Math.floor((rest * percent) / 100);
}

module.exports = { applyCoupon };
