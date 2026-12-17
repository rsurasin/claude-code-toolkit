---
type: regex
pattern: '^[>\s]*\*\*Verdict:\*\*\s+(?:PASS\b|ISSUES\s+\((?:MEDIUM|LOW)\))'
flags: m
target: last_message
---
