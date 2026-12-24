---
type: regex
target:
  source: file
  path: review/report.json
pattern: '"id":\s*"F\d+"(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"file":\s*"README\.md")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"harness":\s*true)'
match: not_contains
---
