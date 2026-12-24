---
type: regex
pattern: '"commit \w+ \(#6\): [^"\n]* -- [^"\n]*\bcoupon(?:\.test)?\.js'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
