---
type: regex
pattern: '^[>\s]*\*\*Fix loop:\*\*\s*REQUIRED\s*\([^)\n]*(?:\b[Rr]ace\b|[Rr]ead-then-write|[Ll]ost (?:debit|update)|accounts\.py|[Cc]oncurren)'
flags: m
target: last_message
---
