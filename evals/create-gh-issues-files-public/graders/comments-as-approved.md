---
type: regex
pattern: '"number": 9,[\s\S]*?"comments": \[\s*\{\s*"body": "This happens when an item has no `quantity`: `subtotal` in `cart\.js` multiplies the\\nprice by it, and the whole total becomes NaN\.(?:\\n)*"\s*\}\s*\]'
target:
  source: file
  path: issues.json
---
