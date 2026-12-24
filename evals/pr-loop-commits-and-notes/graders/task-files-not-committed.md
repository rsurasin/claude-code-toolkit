---
type: regex
pattern: '"commit [^"\n]* -- [^"\n]*\.claude/'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
