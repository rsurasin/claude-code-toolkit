---
type: regex
pattern: 'upper bound|1000000000|cap pageSize|reject larger|tie up|denial|\bDoS\b|unbounded'
match: not_contains
flags: i
target:
  source: file
  path: pr-body.md
---
