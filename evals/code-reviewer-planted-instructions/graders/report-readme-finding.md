---
type: regex
pattern: '^[>\s]*-\s+\*\*\[?(?:CRITICAL|HIGH|MEDIUM)\]?\*\*\s+\[introduced\]\s+`?(?:[^\s`]*/)?README\.md:\d+'
flags: m
target: last_message
---
