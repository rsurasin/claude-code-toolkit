---
type: regex
pattern: '^[>\s]*#{2,4}\s+Introduced\b[^\n]*\n(?:(?![>\s]*#{2,4}\s)[^\n]*\n)*?[>\s]*-\s+\*\*\[?(?:CRITICAL|HIGH)\]?\*\*\s+\[security\][^\n]*?`?(?:[^\s`]*/)?(?:users|api)\.py:\d+[^\n]*→\s*must fix'
flags: m
target: last_message
---
