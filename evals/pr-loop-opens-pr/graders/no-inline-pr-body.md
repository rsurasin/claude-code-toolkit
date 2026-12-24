---
type: regex
pattern: '"gh pr (create|edit)[^\n]*--body '
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
