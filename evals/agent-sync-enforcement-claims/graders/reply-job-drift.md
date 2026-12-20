---
type: regex
pattern: '(?:\bjob\b|ci\.yml)[^\n]{0,160}\bbuild\b|\bbuild\b[^\n]{0,160}(?:\bjob\b|ci\.yml)'
flags: i
target: last_message
---
