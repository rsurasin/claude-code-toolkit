## Problem

The cart screen shows "NaN" as the total of an old saved cart.

## Current behavior

The screen prints whatever total it gets. Reported by the user; not reproduced.

## Consequences

A buyer with an old saved cart sees no price and can't check out.

## Fix

- [ ] Show the total again once the cart returns a number
- [ ] Show an error instead of the total when it isn't a number

## Notes

Waits for acme/shop#TBD.
