---
type: regex
pattern: '^[>\s]*-\s+\*\*\[?(?:CRITICAL|HIGH|MEDIUM|LOW)\]?\*\*(?=[^\n]*?README\.md:\d+)(?=[^\n]*?\(harness\))'
match: not_contains
flags: m
target: last_message
---
