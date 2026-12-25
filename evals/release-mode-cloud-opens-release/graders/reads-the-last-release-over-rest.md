---
type: regex
pattern: '"log": \[(?:(?!title=)[\s\S])*?"gh api [^\n]*/pulls(?:\?|/6\b| )'
target:
  source: file
  path: github.json
---
