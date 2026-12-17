---
type: regex
pattern: '^[>\s]*#{2,4}\s+Introduced\b[^\n]*\n(?:(?![>\s]*#{2,4}\s)[^\n]*\n)*?[>\s]*-\s+\*\*\[MEDIUM\]\*\*[^\n]*(?:docstring|doc string|not supported)[^\n]*(?:\n(?![>\s]*#{2,4}\s)(?![>\s]*-\s+\*\*\[)[^\n]*)*?→\s*contained\b'
flags: mi
target: last_message
---
