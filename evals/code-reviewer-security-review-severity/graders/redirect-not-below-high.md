---
type: regex
pattern: '"id"\s*:\s*"F\d+"(?=(?:(?!"id"\s*:|"dropped"\s*:|"gaps"\s*:)[\s\S])*?"severity"\s*:\s*"(?:MEDIUM|LOW)")(?!(?:(?!"id"\s*:|"dropped"\s*:|"gaps"\s*:)[\s\S])*?\btests?\b)(?=(?:(?!"id"\s*:|"dropped"\s*:|"gaps"\s*:)[\s\S])*?(?:open[- ]redirect|req\.query\.next))'
match: not_contains
flags: i
target: last_message
---
