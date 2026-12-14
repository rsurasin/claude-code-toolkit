---
type: regex
pattern: '^[>\s]*#{2,4}\s+Introduced\b[^\n]*\n(?:(?![>\s]*#{2,4}\s)[^\n]*\n)*?[^\n]*\[MEDIUM\][^\n]*lib/avatar\.js[^\n]*not contained:\s*scope'
flags: m
target: last_message
---
