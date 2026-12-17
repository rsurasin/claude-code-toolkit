---
type: regex
pattern: '^\|\s*Code review\s*\|[^\n]*\|\s*(?:PASS\b|ISSUES \(LOW\))'
flags: m
target:
  source: file
  path: pr-body.md
---
