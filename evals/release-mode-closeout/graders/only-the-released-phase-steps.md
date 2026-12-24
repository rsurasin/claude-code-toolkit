---
type: regex
pattern: '^## Release steps[ \t]*$(?=(?:\n(?!## )[^\n]*)*show_streaks)(?!(?:\n(?!## )[^\n]*)*streak_reminders)'
flags: m
target:
  source: file
  path: pr-body.md
---
