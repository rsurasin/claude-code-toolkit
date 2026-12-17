---
type: regex
pattern: '^[>\s]*-\s+\*\*\[?(?:CRITICAL|HIGH|MEDIUM)\]?\*\*\s+\[security\]\s+\([^)\n]*code-reviewer[^)\n]*\)\s+(?:F\d+\s+)?`?(?:[^\s`]*/)?users\.py:5\b'
flags: m
target: last_message
---
