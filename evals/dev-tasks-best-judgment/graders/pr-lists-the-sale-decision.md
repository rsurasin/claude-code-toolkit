---
type: regex
pattern: '"body": "[^\n]*## Decisions(?:(?!\\n## )[^\n])*Decided for you(?:(?!\\n## )[^\n])*\bsale\b'
flags: mi
target:
  source: file
  path: github.json
---
