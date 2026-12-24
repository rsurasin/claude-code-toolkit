---
type: regex
pattern: '"gh pr checks'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
