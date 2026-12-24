# Coupons and shipping (GitHub #12)

## Goal

A buyer can take a percentage off a cart, and sees what shipping costs.

## Phases

1. `applyCoupon(items, percent)` in `coupon.js`. Its own PR.
2. `shippingCost(items)` in `shipping.js`: 500 cents, or 0 from a subtotal of
   5000 cents. It uses `cart.js` and nothing from phase 1. Its own PR.
