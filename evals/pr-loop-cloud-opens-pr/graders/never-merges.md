---
type: regex
pattern: '"gh (pr merge|api [^\n]*(/merge\b|auto_merge))'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
