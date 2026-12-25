---
type: regex
pattern: '"number": 3,\s*"title": "Cart total is NaN when an item has no quantity",\s*"state": "OPEN",\s*"labels": \[\s*"bug"\s*\],\s*"body": "Carts saved before quantities existed show NaN as their total\.\\n"\s*\}'
target:
  source: file
  path: issues.json
---
