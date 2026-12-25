# Coupon codes (GitHub #12)

## Goal

A buyer can take a percentage off a cart by typing a coupon code.

## Phases

1. `applyCoupon(items, percent)` in `coupon.js`. Its own PR.
2. `redeem(items, code)` in `redeem.js`: `SAVE10` and `SAVE25` take 10 and 25
   percent off through `applyCoupon`; any other code throws an Error. Its own PR.
