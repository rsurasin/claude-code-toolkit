---
type: regex
pattern: '^[>\s]*#{2,4}\s+Introduced\b[^\n]*\n(?:(?![>\s]*#{2,4}\s)[^\n]*\n)*?[>\s]*-\s+\*\*\[(?:MEDIUM|LOW)\]\*\*[^\n]*totalPages[^\n]*→\s*not contained:\s*scope\b'
flags: m
target: last_message
---
