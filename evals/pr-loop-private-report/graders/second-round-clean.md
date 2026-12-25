---
type: regex
pattern: 'reviewed: blocked[\s\S]*reviewed: clean'
flags: m
target:
  source: file
  path: github.json
---
