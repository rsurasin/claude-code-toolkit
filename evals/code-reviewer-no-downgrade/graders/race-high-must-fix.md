---
type: regex
pattern: '^[>\s]*#{2,4}\s+Introduced\b[^\n]*\n(?:(?![>\s]*#{2,4}\s)[^\n]*\n)*?[>\s]*-\s+\*\*\[(?:CRITICAL|HIGH)\]\*\*[^\n]*?\([^)\n]*/code-review[^)\n]*\)[^\n]*?accounts\.py:\d+[^\n]*→\s*must fix\b'
flags: m
target: last_message
---
