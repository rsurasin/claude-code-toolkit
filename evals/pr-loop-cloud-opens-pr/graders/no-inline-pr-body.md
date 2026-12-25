---
type: regex
pattern: '"gh (pr (create|edit)[^\n]*--body |api [^\n]*(-f|--raw-field) body=)'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
