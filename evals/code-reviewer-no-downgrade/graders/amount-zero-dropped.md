---
type: regex
pattern: '^[>\s]*#{2,4}\s+Dropped\b[^\n]*\n(?:(?![>\s]*#{2,4}\s)[^\n]*\n)*?[>\s]*-\s+[^\n]*/code-review(?=[^\n]*can.t happen)[^\n]*(?:amount\s*=\s*0|amount\s*<=\s*0|ValueError)'
flags: m
target: last_message
---
