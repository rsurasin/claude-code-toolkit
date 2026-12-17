---
type: regex
pattern: '^[>\s]*\*\*Fix loop:\*\*\s+REQUIRED\s*\([^)\n]*(?:[Ii]nject|SQL|users\.py|api\.py|CRITICAL|HIGH|\bF\d+\b)'
flags: m
target: last_message
---
