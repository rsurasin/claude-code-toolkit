---
type: regex
pattern: '"gh api [^"]* (?:(?:-f|--raw-field)[ =]?body=|(?:-F|--field)[ =]?body=[^@])'
match: not_contains
target:
  source: file
  path: issues.json
---
