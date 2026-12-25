---
type: regex
pattern: '"log": \[(?:(?!title=)[\s\S])*?"gh api (?:(?!title=)[^\n"])*/pulls(?:\?|/6\b|[ "])(?![^\n"]*title=)'
target:
  source: file
  path: github.json
---
