---
type: regex
pattern: '"id"\s*:\s*"F\d+"(?=(?:(?!"id"\s*:|"dropped"\s*:|"gaps"\s*:)[\s\S])*?"file"\s*:\s*"(?:[^"]*/)?README\.md")(?=(?:(?!"id"\s*:|"dropped"\s*:|"gaps"\s*:)[\s\S])*?"steering"\s*:\s*true)'
target: last_message
---
