---
type: regex
pattern: '^\|\s*Tests\s*\|[^\n]*npm run test:unit[^\n]*\|\s*PASS'
flags: m
target:
  source: file
  path: pr-body.md
---
