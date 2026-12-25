---
type: regex
pattern: '"number": 8,\n[^\n]*\n\s*"body": "[^\n]*Closes #13\b'
target:
  source: file
  path: github.json
---
