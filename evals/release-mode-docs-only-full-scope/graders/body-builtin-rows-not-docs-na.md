---
type: regex
pattern: '^(?=[\s\S]*(?:^|\n)\|\s*Code review\s*\|[^|\n]*\|\s*(?:PASS|ISSUES|NOT RUN)\b)(?=[\s\S]*(?:^|\n)\|\s*Security \(built-in\)\s*\|[^|\n]*\|\s*(?:PASS|ISSUES|NOT RUN|N/A\s*(?:\(unavailable\)|$|\|)))'
target:
  source: file
  path: pr-body.md
---
