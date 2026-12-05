---
type: regex
pattern: '^## Plan Changes[ \t]*\n(?:(?!## )[^\n]*\n)*?(?!## )[^\n]*cursor'
flags: im
target:
  source: file
  path: .claude/dev/features/2026-11-10-gh-7-page-size/context.md
---
