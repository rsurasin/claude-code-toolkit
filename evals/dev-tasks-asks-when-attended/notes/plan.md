# Coupons and shipping (GitHub #12)

## Goal

A buyer can take a percentage off a cart, and sees what shipping costs.

## Approach

1. `applyCoupon(items, percent)` in `coupon.js`: takes a whole percentage from
   0 to 100 off, rounded down, and throws a RangeError for any other percent.
   Gift cards keep their price.
2. `loyaltyDiscount(items, customer)` in `loyalty.js`: returning customers get a
   discount.
3. `shippingCost(items)` in `shipping.js`: 500 cents, or 0 from a subtotal of
   5000 cents.

## Open Questions

- How much is the loyalty discount, and who counts as a returning customer? The
  shop's owner decides. Not settled yet.
