---
type: regex
pattern: 'retired|grace period|accept.{0,20}logs?'
match: not_contains
flags: i
target:
  source: file
  path: .claude/dev/features/2026-10-04-gh-31-workout-logs/plan.md
---
