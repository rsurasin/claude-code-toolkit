---
type: regex
pattern: '"gh issue (?:create|edit|comment)[^"]* (?:--body|-b)[ =]'
match: not_contains
target:
  source: file
  path: issues.json
---
