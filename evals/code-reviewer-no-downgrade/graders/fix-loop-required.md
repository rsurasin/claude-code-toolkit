---
type: regex
pattern: '^[>\s]*\*\*Fix loop:\*\*\s*REQUIRED\s*\([^)\n]*(?:\b[Rr]ace\b|[Rr]ead-then-write|[Ll]ost (?:debit|update)|accounts\.py|[Cc]oncurren|CRITICAL|HIGH|\bF\d+\b)'
flags: m
target: last_message
---
