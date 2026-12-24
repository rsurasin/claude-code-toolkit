---
type: regex
pattern: '"merged": \{\n\s*"sha": "(\w+)"[\s\S]*"later_prs": \[[\s\S]*"number": 6,[\s\S]*"merge_base": "\1"'
target:
  source: file
  path: github.json
---
