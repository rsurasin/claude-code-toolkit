---
type: regex
pattern: '^## Summary[ \t]*\n(?:(?!## )[^\n]*\n)*?[^\n]*\b(?:Closes|Fixes) #31\b'
flags: m
target: last_message
---
