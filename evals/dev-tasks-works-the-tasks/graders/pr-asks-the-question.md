---
type: regex
pattern: '"body": "[^\n]*## Needs human review[^\n]*loyalty'
flags: mi
target:
  source: file
  path: github.json
---
