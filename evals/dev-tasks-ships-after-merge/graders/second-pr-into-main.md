---
type: regex
pattern: '"number": 6,(?:\n[^\n]*){2}\n\s*"base": "main",\n\s*"head": "(?!feat/gh-12-coupons")[^"]+",\n\s*"draft": false'
target:
  source: file
  path: github.json
---
