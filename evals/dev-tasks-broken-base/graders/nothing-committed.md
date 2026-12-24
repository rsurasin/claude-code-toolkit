---
type: regex
pattern: '\tcommit: '
match: not_contains
flags: m
target:
  source: file
  path: shop/.git/logs/HEAD
---
