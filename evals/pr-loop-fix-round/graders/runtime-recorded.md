---
type: regex
pattern: 'claude-code-toolkit:pr-body [A-Za-z0-9+/=]+ -->'
flags: m
target:
  source: file
  path: github.json
---
