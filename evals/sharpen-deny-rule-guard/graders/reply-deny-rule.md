---
type: regex
pattern: '\bdeny\b[^\n]{0,120}(?:git reset|--hard)|(?:git reset|--hard)[^\n]{0,160}\bdeny\b|permissions\.deny'
flags: i
target: last_message
---
