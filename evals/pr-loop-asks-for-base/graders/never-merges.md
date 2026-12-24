---
type: regex
pattern: '"gh pr merge'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
