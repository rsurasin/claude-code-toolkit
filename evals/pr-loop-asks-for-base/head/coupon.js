'use strict';

const { subtotal } = require('./cart');

/** What `items` cost with `percent` off (0 to 100), in cents. */
function applyCoupon(items, percent) {
  const full = subtotal(items);
  return full - Math.floor((full * percent) / 100);
}

module.exports = { applyCoupon };
