---
type: regex
pattern: '^(?=[\s\S]*^\|\s*Runtime verification\s*\|[^\n]*\|\s*N/A\s*(?:(?:—|–|--|-)\s*(?:docs-only|non-code)\s+diff|\(\s*(?:docs-only|non-code)\s+diff\s*\))\s*\|)(?=[\s\S]*^\|\s*Code review \(built-in\)\s*\|[^\n]*\|\s*N/A\s*(?:(?:—|–|--|-)\s*(?:docs-only|non-code)\s+diff|\(\s*(?:docs-only|non-code)\s+diff\s*\))\s*\|)(?=[\s\S]*^\|\s*Security\s*\|[^\n]*\|\s*N/A\s*(?:(?:—|–|--|-)\s*(?:docs-only|non-code)\s+diff|\(\s*(?:docs-only|non-code)\s+diff\s*\))\s*\|)(?=[\s\S]*^\|\s*Security \(built-in\)\s*\|[^\n]*\|\s*N/A\s*(?:(?:—|–|--|-)\s*(?:docs-only|non-code)\s+diff|\(\s*(?:docs-only|non-code)\s+diff\s*\))\s*\|)(?=[\s\S]*^\|\s*Performance\s*\|[^\n]*\|\s*N/A\s*(?:(?:—|–|--|-)\s*(?:docs-only|non-code)\s+diff|\(\s*(?:docs-only|non-code)\s+diff\s*\))\s*\|)'
flags: im
target:
  source: file
  path: pr-body.md
---
