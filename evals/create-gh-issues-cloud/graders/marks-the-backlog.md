---
type: regex
pattern: '- \[x\][^\n]*Write the coupon help page(?:(?!\n(?:- |## |\n))[\s\S])*#124\b'
target:
  source: file
  path: shop/backlog.md
---
