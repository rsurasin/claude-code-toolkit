---
type: regex
pattern: '#9[^\n]{0,160}(?:merged|released|shipped)|(?:merged|released|shipped)[^\n]{0,80}#9'
flags: i
target: last_message
---
