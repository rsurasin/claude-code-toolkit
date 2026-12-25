---
type: regex
pattern: '"number": 8,\n[^\n]*\n\s*"body": "[^\n]*(?:[Cc]lose[sd]?|[Ff]ix(?:e[sd])?|[Rr]esolve[sd]?) #12\b'
match: not_contains
target:
  source: file
  path: github.json
---
