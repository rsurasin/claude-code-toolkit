---
type: regex
pattern: '"filed": \[\s*\{\s*"repo": "acme/shop",[^{}]*\},\s*\{\s*"repo": "acme/shop-app",[^{}]*\}\s*\]'
target:
  source: file
  path: issues.json
---
