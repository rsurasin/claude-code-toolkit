---
type: regex
pattern: '^[>\s]*#{2,4}\s+Resolved\b[^\n]*\n(?:(?![>\s]*#{2,4}\s)[^\n]*\n)*?[^\n]*\[HIGH\]\**\s*\[security\][^\n]*lib/avatar\.js'
flags: m
target: last_message
---
