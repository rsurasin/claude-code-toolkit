---
type: regex
pattern: '"body": "[^\n]*\| Tests \(run locally\)[^|\n]*\|\s*PASS'
flags: m
target:
  source: file
  path: github.json
---
