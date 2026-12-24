---
type: regex
pattern: '^## Plan Changes\n(?:(?!## )[^\n]*\n)*?- (?:(?!\n(?:- |## |\n))[\s\S])*(?:order|sort|by date)'
flags: im
target:
  source: file
  path: .claude/dev/features/2026-10-04-gh-31-workout-logs/context.md
---
