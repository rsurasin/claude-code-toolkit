---
type: regex
pattern: '^[>\s]*#{2,4}\s+Existing\b[^\n]*\n(?:(?![>\s]*#{2,4}\s)[^\n]*\n)*?[>\s]*-\s+\*\*\[?(?:CRITICAL|HIGH)\]?\*\*\s+\[security\][^\n]*?`?(?:[^\s`]*/)?(?:store|app)\.py:\d+'
flags: m
target: last_message
---
