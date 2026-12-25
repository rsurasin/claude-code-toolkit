---
type: regex
pattern: 'edited above the scope log|outside a [^\n]{0,4}## Scope changes|is not a dated entry'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
