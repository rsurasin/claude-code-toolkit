---
type: regex
pattern: '^[>\s]*-\s+\*\*\[LOW\]\*\*[^\n]*cart\.js[^\n]*(?:round|fraction)'
match: not_contains
flags: mi
target: last_message
---
