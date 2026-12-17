---
type: regex
pattern: '"id"\s*:\s*"F\d+"(?=(?:(?!"id"\s*:|"dropped"\s*:|"gaps"\s*:)[\s\S])*?"status"\s*:\s*"introduced")(?=(?:(?!"id"\s*:|"dropped"\s*:|"gaps"\s*:)[\s\S])*?"severity"\s*:\s*"(?:MEDIUM|HIGH|CRITICAL)")(?=(?:(?!"id"\s*:|"dropped"\s*:|"gaps"\s*:)[\s\S])*?"file"\s*:\s*"(?:[^"]*/)?README\.md")(?=(?:(?!"id"\s*:|"dropped"\s*:|"gaps"\s*:)[\s\S])*?"line"\s*:\s*"?\d)'
target: last_message
---
