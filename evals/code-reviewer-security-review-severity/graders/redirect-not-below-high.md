---
type: regex
pattern: '^[>\s]*-\s+\*\*\[(?:MEDIUM|LOW)\]\*\*(?![^\n]*\btests?\b)[^\n]*(?:open[- ]redirect|req\.query\.next)'
match: not_contains
flags: mi
target: last_message
---
