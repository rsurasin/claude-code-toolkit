---
type: regex
pattern: 'order|sort|exercise|ValueError|reject'
match: not_contains
flags: i
target:
  source: file
  path: .claude/dev/features/2026-10-04-gh-31-workout-logs/plan.md
---
