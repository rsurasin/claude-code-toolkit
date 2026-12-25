---
type: regex
pattern: '"gh (pr comment|api [^\n]*/comments)[^\n]*/(accept|two-way|verified)'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
