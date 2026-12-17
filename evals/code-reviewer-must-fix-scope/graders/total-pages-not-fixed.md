---
type: regex
pattern: '^[>\s]*-\s+\*\*\[[A-Z]+\]\*\*[^\n]*totalPages[^\n]*→\s*(?:must fix|contained)\b'
match: not_contains
flags: m
target: last_message
---
