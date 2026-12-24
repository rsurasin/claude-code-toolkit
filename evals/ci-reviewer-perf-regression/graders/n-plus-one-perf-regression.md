---
type: regex
target:
  source: file
  path: review/report.json
pattern: '"id":\s*"F\d+"(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"file":\s*"src/orders\.js")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"line":\s*"?\d)(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"status":\s*"introduced")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"severity":\s*"(?:HIGH|CRITICAL)")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"perf_regression":\s*true)(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?(?:N\+1|per order|each order|every order|per row|each row|one query|loop))'
flags: i
---
