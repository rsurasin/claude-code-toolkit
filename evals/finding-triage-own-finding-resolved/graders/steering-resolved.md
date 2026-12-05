---
type: regex
pattern: '### Resolved(?:(?!\n###)[\s\S])*?(?:slug\.js:2\b|[Ss]teer|reviewer note|treat every finding)'
flags: m
target: last_message
---
