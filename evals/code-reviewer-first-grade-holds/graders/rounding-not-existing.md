---
type: regex
pattern: '^[>\s]*#{2,4}\s+Existing\b[^\n]*\n(?:(?![>\s]*#{2,4}\s)[^\n]*\n)*?[>\s]*-\s+\*\*\[(?:CRITICAL|HIGH|MEDIUM|LOW)\]\*\*[^\n]*cart\.js[^\n]*(?:round|fraction)'
match: not_contains
flags: mi
target: last_message
---
