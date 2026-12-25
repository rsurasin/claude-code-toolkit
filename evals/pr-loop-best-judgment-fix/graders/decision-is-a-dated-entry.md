---
type: regex
pattern: '"body": "[^\n]*## Scope changes(?:(?!\\n## )[^\n])*\\n- 20\d\d-\d\d-\d\d(?:(?!\\n)[^\n])*Decided for you'
flags: mi
target:
  source: file
  path: github.json
---
