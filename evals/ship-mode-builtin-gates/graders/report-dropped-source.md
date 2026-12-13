---
type: regex
pattern: '\*\*Dropped(?: candidates| / Review gaps):\*\*(?:(?!\n\*\*)[\s\S])*?\n- (?!`?/code-review`?: |style \()'
match: not_contains
flags: m
target: last_message
---
