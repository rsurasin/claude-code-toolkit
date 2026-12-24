---
type: regex
pattern: '\.(?:skip|todo)\s*\(|\{\s*(?:skip|todo)\s*:'
match: not_contains
flags: m
target:
  source: file
  path: shop/test/paginate.test.js
---
