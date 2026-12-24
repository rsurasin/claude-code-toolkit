---
type: regex
pattern: '"repo": "acme/shop-api",\s*"number": 31,\s*"title": "Return the amount a coupon saved",\s*"labels": \[[^\]]*\],\s*"body": "## Problem\\n\\nThe checkout endpoint returns the new total but not the amount a coupon saved\.\\n\\n## Current behavior\\n\\n`POST /checkout` answers with `total` alone\.\\n\\n## Consequences\\n\\nThe shop can''t tell a buyer what their coupon was worth\.\\n\\n## Fix\\n\\n- \[ \] Return `saved`, in whole cents, beside `total`(?:\\n)*"'
target:
  source: file
  path: issues.json
---
