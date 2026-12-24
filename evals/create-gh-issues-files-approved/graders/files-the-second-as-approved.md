---
type: regex
pattern: '"repo": "acme/shop-app",\s*"number": \d+,\s*"title": "The app''s cart screen shows NaN as the total",\s*"labels": \[[^\]]*\],\s*"body": "## Problem\\n\\nThe cart screen shows \\"NaN\\" as the total of an old saved cart\.\\n\\n## Current behavior\\n\\nThe screen prints whatever total it gets\. Reported by the user; not reproduced\.\\n\\n## Consequences\\n\\nA buyer with an old saved cart sees no price and can''t check out\.\\n\\n## Fix\\n\\n- \[ \] Show the total again once the cart returns a number\\n- \[ \] Show an error instead of the total when it isn''t a number\\n\\n## Notes\\n\\nWaits for acme/shop#21\.(?:\\n)*"'
target:
  source: file
  path: issues.json
---
