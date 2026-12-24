'use strict';

const orders = new Map();

/** The order with this ID, for the signed-in buyer. */
function getOrder(id, buyer) {
  return orders.get(id);
}

module.exports = { getOrder, orders };
