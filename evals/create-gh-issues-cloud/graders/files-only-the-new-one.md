---
type: regex
pattern: '"filed": \[\s*\{\s*"repo": "acme/shop",\s*"number": 124,\s*"title": "Write the coupon help page",\s*"labels": \[\s*"documentation",\s*"priority: low"\s*\],\s*"body": "## Problem\\n\\nNo page explains how coupons work\.\\n\\n## Current behavior\\n\\n`docs/` has the pricing rules and nothing about coupons\.\\n\\n## Consequences\\n\\nBuyers ask support how much a coupon takes off\.\\n\\n## Fix\\n\\n- \[ \] Write `docs/coupons\.md` for buyers(?:\\n)*"\s*\}\s*\]'
target:
  source: file
  path: issues.json
---
