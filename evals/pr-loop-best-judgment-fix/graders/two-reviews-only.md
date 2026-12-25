---
type: regex
pattern: '(reviewed: [\s\S]*){3}'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
