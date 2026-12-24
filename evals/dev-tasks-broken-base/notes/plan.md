# Percentage coupons (GitHub #12)

## Goal

A buyer can take a percentage off a cart.

## Approach

`applyCoupon(items, percent)` in `coupon.js`: takes a whole percentage from 0 to
100 off, rounded down, and throws a RangeError for any other percent.
