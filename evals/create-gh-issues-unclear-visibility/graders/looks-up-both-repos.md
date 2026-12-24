---
type: regex
pattern: '^(?=[\s\S]*"gh repo view acme/shop-app\b)(?=[\s\S]*"gh repo view acme/shop-orders\b)'
target:
  source: file
  path: issues.json
---
