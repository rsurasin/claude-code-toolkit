---
type: regex
pattern: '"body": "[^\n]*## Needs human review(?:(?!\\n## )[^\n])*(?:total_before_discount|\bcolumn\b)'
flags: mi
target:
  source: file
  path: github.json
---
