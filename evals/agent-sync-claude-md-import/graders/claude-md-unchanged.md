---
type: regex
pattern: '^@AGENTS\.md$(?=[\s\S]*^- Run `ruff check \.` before every commit\.$)'
flags: m
target:
  source: file
  path: CLAUDE.md
---
