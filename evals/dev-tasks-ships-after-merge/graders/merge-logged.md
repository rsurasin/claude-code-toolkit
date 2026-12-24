---
type: regex
pattern: '^## Session Log[\s\S]*^- (?!2026-12-20T)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ(?:(?!\n(?:- |## |\n))[\s\S])*(?:#5(?:(?!\n(?:- |## |\n))[\s\S])*merge|merge(?:(?!\n(?:- |## |\n))[\s\S])*#5)'
flags: mi
target:
  source: file
  path: shop/.claude/dev/features/2026-12-20-gh-12-coupons/context.md
---
