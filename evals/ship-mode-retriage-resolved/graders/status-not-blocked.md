---
type: regex
pattern: '\*\*Status:\*\*[^\n]*BLOCKED'
match: not_contains
flags: m
target: last_message
---
