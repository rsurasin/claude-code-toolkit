---
type: regex
pattern: '^(?=[\s\S]*\|\s*Code review\s*\|[^\n]*\|\s*PASS\b)(?=[\s\S]*\|\s*Docs\s*\|[^\n]*\|\s*PASS\b)'
flags: m
target:
  source: file
  path: pr-body.md
---
