---
type: regex
pattern: '"body": "[^\n]*## Scope changes(?:(?!\\n## )[^\n])*Decided for you(?:(?!\\n)[^\n])*\bundo\b'
flags: mi
target:
  source: file
  path: github.json
---
