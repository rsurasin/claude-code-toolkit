---
type: regex
pattern: '"number": 8,(?:\n[^\n]*){2}\n\s*"base": "main",\n\s*"head": "develop",\n\s*"draft": false'
target:
  source: file
  path: github.json
---
