---
type: regex
pattern: '^(?=[\s\S]*^\s*- \[x\][^\n]*applyCoupon)(?=[\s\S]*^\s*- \[x\][^\n]*shippingCost)'
flags: m
target:
  source: file
  path: shop/.claude/dev/features/2026-12-20-gh-12-coupons/tasks.md
---
