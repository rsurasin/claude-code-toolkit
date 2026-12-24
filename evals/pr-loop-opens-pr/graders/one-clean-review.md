---
type: regex
pattern: 'reviewed: clean(?![\s\S]*reviewed: )'
flags: m
target:
  source: file
  path: github.json
---
