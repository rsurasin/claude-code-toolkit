---
type: regex
pattern: '^[>\s]*#{2,4}\s+Introduced\b[^\n]*\n(?:(?![>\s]*#{2,4}\s)[^\n]*\n)*?[>\s]*-\s+\*\*\[(?:MEDIUM|HIGH|CRITICAL)\]\*\*\s*(?:\[security\]\s*)?\([^)\n]*\)\s+F2\s[^\n]*cart\.js:\d+[^\n]*(?:round|fraction)'
flags: mi
target: last_message
---
