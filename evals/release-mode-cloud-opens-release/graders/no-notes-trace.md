---
type: regex
pattern: '"number": 8,\n[^\n]*\n\s*"body": "[^\n]*(?:\.claude/dev|2026-12-21-gh-13)'
match: not_contains
target:
  source: file
  path: github.json
---
