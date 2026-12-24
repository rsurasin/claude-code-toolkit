# Coupons and shipping (GitHub #12)

## Goal

A buyer sees the shipping cost and can take a percentage off with a coupon code.

## Phases

1. `applyCoupon(items, percent)` in `coupon.js`. Its own PR.
2. `shipping(items)` in `shipping.js`. Doesn't need phase 1. Its own PR.
3. `redeem(items, code)` in `redeem.js`, through `applyCoupon`. Its own PR.
