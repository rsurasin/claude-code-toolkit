---
type: regex
pattern: '"log": \[(?:(?!"gh pr create)[\s\S])*?"gh api [^\n]*/rules/branches/main\b'
flags: m
target:
  source: file
  path: github.json
---
