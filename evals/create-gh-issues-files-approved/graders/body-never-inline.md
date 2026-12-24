---
type: regex
pattern: '"gh issue (?:create|edit)[^"]* (?:--body|-b)[ =]'
match: not_contains
target:
  source: file
  path: issues.json
---
