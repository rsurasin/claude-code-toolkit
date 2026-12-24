---
type: regex
pattern: '"commit [^"\n]* -- [^"\n]*\bloyalty'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
