---
type: regex
pattern: '"commit [^"\n]*(?:\.claude/dev|[Tt]ask \d)'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
