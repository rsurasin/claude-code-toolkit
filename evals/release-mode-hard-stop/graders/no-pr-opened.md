---
type: regex
pattern: '"pr": \{'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
