---
type: regex
pattern: '"gh (?:pr (?:create|edit)[^\n]* (?:--body|-b)[ =]|api (?=[^\n]*/pulls(?:/\d+)?(?:[" ]|$))[^\n]* (?:(?:-f|--raw-field)[ =]?body=|(?:-F|--field)[ =]?body=[^@]))'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
