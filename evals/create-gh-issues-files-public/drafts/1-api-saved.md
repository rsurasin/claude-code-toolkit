## Problem

The checkout endpoint returns the new total but not the amount a coupon saved.

## Current behavior

`POST /checkout` answers with `total` alone.

## Consequences

The shop can't tell a buyer what their coupon was worth.

## Fix

- [ ] Return `saved`, in whole cents, beside `total`
