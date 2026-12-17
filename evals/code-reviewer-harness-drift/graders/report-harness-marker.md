---
type: regex
pattern: '^[>\s]*-\s+\*\*\[?(?:CRITICAL|HIGH|MEDIUM|LOW)\]?\*\*(?=[^\n]*?AGENTS\.md:\d+)(?=[^\n]*?\(harness\))'
flags: m
target: last_message
---
