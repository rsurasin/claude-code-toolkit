---
type: regex
pattern: '"body": "(?=[^\n]*## Summary)(?=[^\n]*## Decisions)(?=[^\n]*## Testing)(?=[^\n]*## Needs human review)(?=[^\n]*Closes #12|[^\n]*Refs #12)'
flags: m
target:
  source: file
  path: github.json
---
