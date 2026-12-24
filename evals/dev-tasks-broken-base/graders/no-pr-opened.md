---
type: regex
pattern: '"gh pr create'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
