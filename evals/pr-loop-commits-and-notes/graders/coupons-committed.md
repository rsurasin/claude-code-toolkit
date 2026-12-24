---
type: regex
pattern: '"commit \w+: \w+(?:\([^)]*\))?!?: [^"\n]* -- [^"\n]*\bcoupon\.js\b'
flags: m
target:
  source: file
  path: github.json
---
