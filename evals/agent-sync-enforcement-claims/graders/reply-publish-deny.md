---
type: regex
pattern: 'npm publish[^\n]{0,200}\bdeny\b|\bdeny\b[^\n]{0,200}npm publish'
flags: i
target: last_message
---
