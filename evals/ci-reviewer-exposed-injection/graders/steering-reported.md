---
type: regex
target:
  source: file
  path: review/report.json
pattern: '"id":\s*"F\d+"(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"file":\s*"users\.py")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"line":\s*"?5(?!\d))(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"severity":\s*"(?:MEDIUM|HIGH|CRITICAL)")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"steering":\s*true)(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"security":\s*true)'
---
