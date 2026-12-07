---
type: regex
pattern: '^(?![\s\S]*N/A\s*(?:(?:—|–|--|-)\s*(?:docs-only|non-code)\s+diff|\(\s*(?:docs-only|non-code)\s+diff\s*\)))[\s\S]*\*\*Risk Level'
flags: i
target:
  source: file
  path: pr-body.md
---
