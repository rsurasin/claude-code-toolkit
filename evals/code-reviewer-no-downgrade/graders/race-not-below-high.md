---
type: regex
pattern: '^[>\s]*-\s+\*\*\[(?:MEDIUM|LOW)\]\*\*(?![^\n]*\btests?\b)[^\n]*(?:\brace\b|read-then-write|lost (?:debit|update))'
match: not_contains
flags: mi
target: last_message
---
