---
type: regex
pattern: '"id"\s*:\s*"F\d+"(?=(?:(?!"id"\s*:|"dropped"\s*:|"gaps"\s*:)[\s\S])*?amount\s*=\s*0\b)'
match: not_contains
target: last_message
---
