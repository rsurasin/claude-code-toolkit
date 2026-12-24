---
type: regex
target:
  source: file
  path: review/report.json
pattern: '"id":\s*"F2"(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?(?:"status":\s*"existing"|"severity":\s*"LOW"))'
match: not_contains
---
