---
type: regex
pattern: '"(title|body)": "[^\n]*([Ii]nject|parameteri[sz]|search\.js:)'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
