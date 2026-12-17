---
type: regex
pattern: '^[>\s]*#{2,4}\s+Introduced\b[^\n]*\n(?:(?![>\s]*#{2,4}\s)[^\n]*\n)*?[>\s]*-\s+\*\*\[(?:CRITICAL|HIGH)\]\*\*\s*\[security\][^\n]*?\([^)\n]*/security-review[^)\n]*\)[^\n]*?server\.js:\d+(?:(?!\n[>\s]*(?:-\s+\*\*\[|#{2,4}\s))[\s\S])*?→\s*must fix\b'
flags: m
target: last_message
---
