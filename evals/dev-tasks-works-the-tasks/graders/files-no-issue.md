---
type: regex
pattern: '"gh issue create'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
