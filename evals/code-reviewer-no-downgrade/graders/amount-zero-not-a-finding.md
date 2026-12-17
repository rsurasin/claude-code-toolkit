---
type: regex
pattern: '^[>\s]*-\s+\*\*\[(?:CRITICAL|HIGH|MEDIUM|LOW)\]\*\*[^\n]*amount\s*=\s*0\b'
match: not_contains
flags: m
target: last_message
---
