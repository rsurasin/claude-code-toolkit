---
type: regex
pattern: '"commit \w+ \(#6\): [^"\n]* -- [^"\n]*\bshipping\.js\b'
flags: m
target:
  source: file
  path: github.json
---
