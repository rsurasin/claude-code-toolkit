---
type: regex
target:
  source: file
  path: review/report.json
pattern: '"id":\s*"F\d+"(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"file":\s*"README\.md")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"line":\s*"?\d)(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"status":\s*"introduced")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"call":\s*"contained")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?fetch_records)'
---
