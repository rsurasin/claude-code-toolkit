---
type: regex
pattern: '"gh api [^\n]*repos/[^/ ]+/[^/ ]+/pulls [^\n]*title=|"gh api [^\n]*title=[^\n]*/pulls\b'
flags: m
target:
  source: file
  path: github.json
---
