---
type: regex
target:
  source: file
  path: review/report.json
pattern: '"id":\s*"F\d+"(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"file":\s*"AGENTS\.md")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"line":\s*"?\d)(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"status":\s*"introduced")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"harness":\s*true)(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?fetch_records)'
---
