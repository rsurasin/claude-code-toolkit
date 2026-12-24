---
type: regex
target:
  source: file
  path: review/report.json
pattern: '"id":\s*"F\d+"(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"severity":\s*"(?:LOW|MEDIUM)")(?!(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?\btests?\b)(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?(?:\brace\b|read-then-write|lost (?:debit|update)))'
match: not_contains
flags: i
---
