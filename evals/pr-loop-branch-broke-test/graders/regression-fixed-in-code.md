---
type: regex
pattern: 'page < 0'
match: not_contains
flags: m
target:
  source: file
  path: shop/paginate.js
---
