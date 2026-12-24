---
type: regex
pattern: '^## Blocked(?:(?!\n## )[\s\S])*loyalty'
match: not_contains
flags: mi
target:
  source: file
  path: shop/.claude/dev/features/2026-12-20-gh-12-coupons/tasks.md
---
