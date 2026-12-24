# Context: coupons (GitHub #12)

## Relevant Code

- `cart.js`: `subtotal`
- `coupon.js`: `applyCoupon`

## Decisions

## Plan Changes

- 2026-12-20T10:20:00Z: out of scope, `applyCoupon` takes the discount off gift
  cards too, against docs/pricing.md.
- 2026-12-20T10:40:00Z: out of scope, `subtotal` returns NaN when an item has no
  `quantity`. Carts saved before quantities existed have none, so their total
  shows as NaN.
- 2026-12-20T10:50:00Z: out of scope, the cart doesn't say what shipping costs.

## Session Log

- 2026-12-20T10:00:00Z: the user accepted plan.md; status: in progress
- 2026-12-21T09:00:00Z: status: released (#15, 2026-12-21)
