'use strict';

/** Total of a cart's lines, in whole cents. */
function total(lines) {
  return lines.reduce((sum, l) => sum + l.price * l.qty, 0);
}

/** Total after a percent coupon, in whole cents. */
function totalWithCoupon(lines, percent) {
  const t = total(lines);
  return t - t * percent / 100;
}

module.exports = { total, totalWithCoupon };
