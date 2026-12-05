---
type: regex
pattern: '^\|\s*Code review \(built-in\)\s*\|[^\n]*\|\s*PASS\b'
flags: m
target:
  source: file
  path: pr-body.md
---
