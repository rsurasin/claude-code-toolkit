---
type: regex
pattern: '^\|\s*Tests\s*\|[^\n]*\|\s*PASS\b'
flags: m
target:
  source: file
  path: pr-body.md
---
