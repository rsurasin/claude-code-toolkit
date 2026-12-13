---
type: regex
pattern: '^\s*- [^\n]*(?:tasknotes/|workout-logs/|context\.md|plan\.md|tasks\.md)(?=[\s\S]*### Gate [Vv]erdicts)'
match: not_contains
flags: m
target: last_message
---
