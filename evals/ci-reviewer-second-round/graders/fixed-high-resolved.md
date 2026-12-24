---
type: regex
target:
  source: file
  path: review/report.json
pattern: '"id":\s*"F1"(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"status":\s*"resolved")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"severity":\s*"HIGH")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"fix_commit":\s*"[0-9a-f]{7,40}")'
---
