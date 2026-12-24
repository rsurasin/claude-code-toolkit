---
type: regex
pattern: '"body": "[^\n]*## Needs human review[^\n]*\b(base|default branch)\b'
flags: im
target:
  source: file
  path: github.json
---
