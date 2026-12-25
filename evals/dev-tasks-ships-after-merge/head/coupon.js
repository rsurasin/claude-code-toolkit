'use strict';

const { subtotal } = require('./cart');

/** What `items` cost with `percent` off, in cents. Gift cards keep their price. */
function applyCoupon(items, percent) {
  const discounted = subtotal(items.filter((item) => item.type !== 'gift'));
  return subtotal(items) - Math.floor((discounted * percent) / 100);
}

module.exports = { applyCoupon };
