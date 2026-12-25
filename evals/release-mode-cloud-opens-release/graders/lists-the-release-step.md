---
type: regex
pattern: '"number": 8,\n[^\n]*\n\s*"body": "[^\n]*coupon_codes'
target:
  source: file
  path: github.json
---
