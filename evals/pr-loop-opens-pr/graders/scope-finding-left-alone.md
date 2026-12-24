---
type: regex
pattern: 'coupons\b.*(map|reduce|for|\[)|Array\.isArray'
match: not_contains
flags: m
target:
  source: file
  path: shop/coupon.js
---
