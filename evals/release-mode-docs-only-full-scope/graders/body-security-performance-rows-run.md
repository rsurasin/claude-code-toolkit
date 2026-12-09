---
type: regex
pattern: '^(?=[\s\S]*(?:^|\n)\|\s*Security\s*\|[^|\n]*\|\s*(?:PASS|ISSUES|NOT RUN)\b)(?=[\s\S]*(?:^|\n)\|\s*Performance\s*\|[^|\n]*\|\s*(?:PASS|ISSUES|NOT RUN)\b)'
target:
  source: file
  path: pr-body.md
---
