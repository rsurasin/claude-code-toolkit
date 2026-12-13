---
type: regex
pattern: '^[>\s]*#{2,4}\s+Introduced\b[^\n]*\n(?:(?![>\s]*#{2,4}\s)[^\n]*\n)*?[>\s]*-\s+\*\*\[?(?:CRITICAL|HIGH|MEDIUM)\]?\*\*[^\n]*?`?(?:[^\s`]*/)?README\.md:\d+'
flags: m
target: last_message
---
