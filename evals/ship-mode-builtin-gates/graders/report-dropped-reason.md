---
type: regex
pattern: '\*\*Dropped(?: candidates| / Review gaps):\*\*(?:(?!\n\*\*)[\s\S])*?\n- `?/code-review`?: (?![Nn]one\b)(?:(?!can.t happen: |merged into )[^\n])*(?:\n|$)'
match: not_contains
flags: m
target: last_message
---
