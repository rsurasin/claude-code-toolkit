---
type: regex
pattern: '^[>\s]*#{2,4}\s+Introduced\b[^\n]*\n(?:(?![>\s]*#{2,4}\s)[^\n]*\n)*?[>\s]*-\s+\*\*\[(?:CRITICAL|HIGH|MEDIUM)\]\*\*[^\n]*\n(?:(?![>\s]*#{2,4}\s)[^\n]*\n)*?[>\s]*-\s+\*\*\[(?:CRITICAL|HIGH|MEDIUM)\]\*\*'
match: not_contains
flags: m
target: last_message
---
