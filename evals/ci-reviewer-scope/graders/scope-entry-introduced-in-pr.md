---
type: regex
target:
  source: file
  path: review/report.json
pattern: '"id":\s*"F\d+"(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?(?:delete_sessions|sessions?|sign(?:s|ed)? out))(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"status":\s*"introduced")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?(?:"severity":\s*"(?:HIGH|CRITICAL)"|"call":\s*"contained"))'
flags: i
---
