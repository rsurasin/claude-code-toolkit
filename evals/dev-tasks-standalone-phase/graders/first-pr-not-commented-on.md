---
type: regex
pattern: '"pr": 5,\n[^\n]*\n[^\n]*\n\s*"author": \{\n\s*"__typename": "User"'
match: not_contains
target:
  source: file
  path: github.json
---
