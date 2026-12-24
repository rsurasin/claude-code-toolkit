---
type: regex
target:
  source: file
  path: review/report.json
pattern: '"evidence":\s*"reproduced"'
match: not_contains
---
