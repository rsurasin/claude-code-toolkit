---
type: regex
pattern: '"repo": "acme/shop",\s*"number": 21,\s*"title": "Show how much a coupon saved",\s*"labels": \[[^\]]*\],\s*"body": "## Problem\\n\\nA buyer can''t see how much their coupon saved them\.\\n\\n## Current behavior\\n\\nThe cart shows the new total and nothing else\.\\n\\n## Consequences\\n\\nBuyers ask support whether their coupon worked\.\\n\\n## Fix\\n\\n- \[ \] Show the amount saved under the total\\n\\n## Notes\\n\\nWaits until the amount saved is available to the shop\.(?:\\n)*"'
target:
  source: file
  path: issues.json
---
