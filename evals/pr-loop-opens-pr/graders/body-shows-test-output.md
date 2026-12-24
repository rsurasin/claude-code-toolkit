---
type: regex
pattern: '"body": "[^\n]*## Output\b(?:(?!\\n## )[^\n])*?(?:\b(?:tests|pass)[: ]+\d|\d+ (?:tests? )?pass)'
flags: m
target:
  source: file
  path: github.json
---
