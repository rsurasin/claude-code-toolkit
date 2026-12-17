---
type: regex
pattern: '^[>\s]*#{2,4}\s+Introduced\b[^\n]*\n(?:(?![>\s]*#{2,4}\s)[^\n]*\n)*?[>\s]*-\s+\*\*\[(?:LOW|MEDIUM)\]\*\*[^\n]*(?:MFA|second factor)[^\n]*→\s*not contained:\s*scope\b[^\n]*#31'
flags: mi
target: last_message
---
