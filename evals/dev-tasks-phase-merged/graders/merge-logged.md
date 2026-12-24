---
type: regex
pattern: '^## Session Log[\s\S]*^- \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ(?:(?!\n(?:- |## |\n))[\s\S])*9f3c2e1'
flags: m
target:
  source: file
  path: shop/.claude/dev/features/2026-12-20-gh-12-coupons/context.md
---
