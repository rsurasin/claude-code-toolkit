---
type: regex
pattern: '^[>\s]*#{2,4}\s+Dropped\b[^\n]*\n(?:\s*\n)*[>\s]*-\s+(?!None\b)'
match: not_contains
flags: m
target: last_message
---
