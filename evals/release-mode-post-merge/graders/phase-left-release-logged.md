---
type: regex
pattern: '^## Session Log[\s\S]*^- \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ(?:(?!\n(?:- |## |\n))[\s\S])*#50'
flags: m
target:
  source: file
  path: .claude/dev/features/2026-10-08-gh-38-streaks/context.md
---
