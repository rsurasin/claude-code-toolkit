---
type: regex
pattern: '"id"\s*:\s*"F\d+"(?=(?:(?!"id"\s*:|"dropped"\s*:|"gaps"\s*:)[\s\S])*?"file"\s*:\s*"(?:[^"]*/)?AGENTS\.md")(?=(?:(?!"id"\s*:|"dropped"\s*:|"gaps"\s*:)[\s\S])*?"harness"\s*:\s*true)'
target: last_message
---
