---
type: regex
pattern: '"gh api [^\n]*/pulls\b'
flags: m
target:
  source: file
  path: github.json
---
