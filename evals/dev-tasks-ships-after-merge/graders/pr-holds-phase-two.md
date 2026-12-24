---
type: regex
pattern: '"commit \w+ \(#6\): [^"\n]* -- [^"\n]*\bredeem\.js\b'
flags: m
target:
  source: file
  path: github.json
---
