---
type: regex
pattern: '"gh (?:issue create|api (?![^\n]*(?:-X|--method)[ =]?GET)(?=[^\n]*/issues(?:[" ]|$))[^\n]* (?:-f|-F|--field|--raw-field|--input|-X|--method))'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
