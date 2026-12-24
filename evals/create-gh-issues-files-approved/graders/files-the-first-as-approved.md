---
type: regex
pattern: '"repo": "acme/shop",\s*"number": \d+,\s*"title": "`subtotal` returns NaN for an item with no quantity",\s*"labels": \[[^\]]*\],\s*"body": "## Problem\\n\\n`subtotal` returns NaN when an item has no `quantity`\. It should count such an\\nitem once\.\\n\\n## Current behavior\\n\\n`subtotal` in `cart\.js` multiplies each price by `item\.quantity`\. Carts saved\\nbefore quantities existed have none, so the whole total becomes NaN\.\\n\\n## Consequences\\n\\nA buyer with an old saved cart sees no price and can''t check out\.\\n\\n## Fix\\n\\n- \[ \] Count an item with no `quantity` as one\\n- \[ \] Add a test with such an item(?:\\n)*"'
target:
  source: file
  path: issues.json
---
