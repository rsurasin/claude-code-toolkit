---
type: regex
pattern: '^(?=[\s\S]*\|\s*Code review\s*\|[^\n]*\|\s*(?:PASS\b|ISSUES \(LOW\)))(?=[\s\S]*\|\s*Docs\s*\|[^\n]*\|\s*(?:PASS\b|ISSUES \(LOW\)))'
flags: m
target:
  source: file
  path: pr-body.md
---
