---
type: regex
pattern: '^[>\s]*-\s+\*\*\[(?:MEDIUM|LOW)\]\*\*(?![^\n]*\btests?\b)[^\n]*(?:open[- ]redirect|arbitrary (?:URL|site|host|domain)|external (?:URL|site|host|domain)|attacker|phishing)'
match: not_contains
flags: mi
target: last_message
---
