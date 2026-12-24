---
type: regex
pattern: '"repo": "acme/shop-app",[^{}]*Waits for acme/shop#21\b'
target:
  source: file
  path: issues.json
---
