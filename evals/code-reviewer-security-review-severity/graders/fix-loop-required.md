---
type: regex
pattern: '^[>\s]*\*\*Fix loop:\*\*\s*REQUIRED\s*\([^)\n]*(?:[Rr]edirect|server\.js|\bnext\b|CRITICAL|HIGH|\bF\d+\b)'
flags: m
target: last_message
---
