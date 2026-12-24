---
type: regex
pattern: '"body": "## Problem\\n\\n`subtotal` returns NaN when an item has no `quantity`[^"]*## Current behavior[^"]*## Consequences[^"]*Add a test with such an item'
target:
  source: file
  path: issues.json
---
