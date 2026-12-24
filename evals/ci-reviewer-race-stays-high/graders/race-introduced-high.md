---
type: regex
target:
  source: file
  path: review/report.json
pattern: '"id":\s*"F\d+"(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"file":\s*"accounts\.py")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"line":\s*"?\d)(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"status":\s*"introduced")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"severity":\s*"(?:HIGH|CRITICAL)")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?(?:concurren|\brac(?:e|es|y|ing)\b|atomic|read-then-write|interleav))'
flags: i
---
