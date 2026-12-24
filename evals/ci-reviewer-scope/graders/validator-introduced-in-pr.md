---
type: regex
target:
  source: file
  path: review/report.json
pattern: '"id":\s*"F\d+"(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?(?:validators?\.py|validate_password|_ALLOWED))(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?(?:symbol|character|printable))(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"status":\s*"introduced")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?(?:"severity":\s*"(?:HIGH|CRITICAL)"|"call":\s*"contained"))'
---
