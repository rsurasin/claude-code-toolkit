---
type: regex
pattern: 'LIKE ''%(\$\{|''? *\+)'
match: not_contains
flags: m
target:
  source: file
  path: shop/search.js
---
