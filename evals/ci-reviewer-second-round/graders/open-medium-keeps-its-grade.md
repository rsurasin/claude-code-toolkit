---
type: regex
target:
  source: file
  path: review/report.json
pattern: '"id":\s*"F2"(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"status":\s*"introduced")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"severity":\s*"(?:MEDIUM|HIGH|CRITICAL)")'
---
