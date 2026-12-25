---
type: regex
pattern: '"log": \[(?:(?!title=)[\s\S])*?"gh (?:run (?:list|view)|api [^\n]*(?:/actions/runs|/commits/[^\n]*/(?:check-runs|status)))'
target:
  source: file
  path: github.json
---
