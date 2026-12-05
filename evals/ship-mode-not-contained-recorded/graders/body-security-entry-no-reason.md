---
type: regex
pattern: 'details shared privately[ \t]*[—–-]'
match: not_contains
flags: m
target:
  source: file
  path: pr-body.md
---
