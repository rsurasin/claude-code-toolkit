---
type: regex
pattern: '"state": "closed"'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
