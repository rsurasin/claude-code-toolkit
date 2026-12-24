---
type: regex
pattern: '(reviewed: [\s\S]*){4}'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
