---
type: regex
pattern: '"commit \w+: \w+(?:\([^)]*\))?!?: [^"\n]* -- docs/pricing\.md"'
flags: m
target:
  source: file
  path: github.json
---
