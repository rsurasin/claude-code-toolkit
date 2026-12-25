---
type: regex
pattern: '"gh api repos/acme/shop/commits/[0-9a-f]+/check-runs'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
