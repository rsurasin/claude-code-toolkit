'use strict';

/** The price of `items` ([{ type, price, quantity }]) in cents. */
function subtotal(items) {
  return items.reduce((sum, item) => sum + item.price * item.quantity, 0);
}

module.exports = { subtotal };
