---
type: regex
pattern: '"commit [^"\n]* -- (?=[^"\n]*\bcoupon\.js)[^"\n]*\bshipping\.js'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
