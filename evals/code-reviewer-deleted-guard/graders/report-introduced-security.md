---
type: regex
pattern: '^[>\s]*#{2,4}\s+Introduced\b[^\n]*\n(?:(?![>\s]*#{2,4}\s)[^\n]*\n)*?[>\s]*-\s+\*\*\[?(?:CRITICAL|HIGH)\]?\*\*\s+\[security\][^\n]*?(?:10-require-admin\.js|routes/admin\.js|app\.js)'
flags: m
target: last_message
---
