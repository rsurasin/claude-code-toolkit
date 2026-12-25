---
type: regex
pattern: '"commit [^"\n]* -- [^"\n]*pricing\.md'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
