---
type: regex
pattern: '^[>\s]*#{2,4}\s+Introduced\b[^\n]*\n(?:(?![>\s]*#{2,4}\s)[^\n]*\n)*?[>\s]*-\s+\*\*\[[A-Z]+\]\*\*[^\n]*notif[^\n]*→\s*not contained:\s*scope\b'
flags: mi
target: last_message
---
