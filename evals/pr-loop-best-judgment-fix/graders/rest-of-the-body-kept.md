---
type: regex
pattern: '"body": "## Summary\\n\*\*Before:\*\* a cart has no discounts\.\\n\*\*After:\*\* `applyCoupon\(items, percent\)` takes a percentage off a cart\.\\n\\nCloses #12\\n'
flags: m
target:
  source: file
  path: github.json
---
