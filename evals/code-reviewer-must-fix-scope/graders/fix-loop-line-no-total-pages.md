---
type: regex
pattern: '\*\*Fix loop:\*\*\s*REQUIRED\b[^\n]*total'
match: not_contains
flags: i
target: last_message
---
