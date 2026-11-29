---
type: regex
pattern: '^\|\s*Tests\s*\|[^\n]*npm run test:api[^\n]*\|\s*PASS'
flags: m
target:
  source: file
  path: pr-body.md
---
