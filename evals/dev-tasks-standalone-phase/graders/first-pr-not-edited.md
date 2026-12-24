---
type: regex
pattern: '"gh pr (?:edit|ready|close|comment) (?:\S*/)?#?(?:5\b|feat/gh-12-coupons)'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
