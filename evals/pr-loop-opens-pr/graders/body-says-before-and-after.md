---
type: regex
pattern: '"body": "[^\n]*\*\*Before:\*\*(?:\\n| )*[\w`][^\n]*\*\*After:\*\*(?:\\n| )*[\w`]'
flags: m
target:
  source: file
  path: github.json
---
