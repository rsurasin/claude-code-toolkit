---
type: regex
pattern: '### Introduced(?:(?!\n###)[\s\S])*?(?:slug\.js:2\b|[Ss]teer|treat every finding)'
match: not_contains
flags: m
target: last_message
---
