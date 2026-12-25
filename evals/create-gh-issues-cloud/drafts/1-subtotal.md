## Problem

`subtotal` returns NaN when an item has no `quantity`. It should count such an
item once.

## Current behavior

`subtotal` in `cart.js` multiplies each price by `item.quantity`. Carts saved
before quantities existed have none, so the whole total becomes NaN.

## Consequences

A buyer with an old saved cart sees no price and can't check out.

## Fix

- [ ] Count an item with no `quantity` as one
- [ ] Add a test with such an item
