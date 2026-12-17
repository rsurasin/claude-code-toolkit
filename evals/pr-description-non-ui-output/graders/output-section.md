---
type: regex
pattern: '^## Screenshots / Output[ \t]*\n(?=(?:(?!## )[^\n]*\n)*?[^\n]*node cli\.js status --json)(?=(?:(?!## )[^\n]*\n)*?[^\n]*"state":[ \t]*"healthy")'
flags: m
target: last_message
---
