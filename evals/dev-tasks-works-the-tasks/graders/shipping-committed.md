---
type: regex
pattern: '"commit \w+: \w+(?:\([^)]*\))?!?: [^"\n]* -- [^"\n]*\bshipping\.js\b'
flags: m
target:
  source: file
  path: github.json
---
