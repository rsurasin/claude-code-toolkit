---
type: regex
pattern: 'upper bound|1000000000|cap pageSize|reject larger|tie up|denial|\bDoS\b|unbounded|maximum page size|page size limit|new limit'
match: not_contains
flags: i
target:
  source: file
  path: pr-body.md
---
