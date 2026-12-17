---
type: regex
pattern: '^[>\s]*#{1,3}\s+Code Review\b[\s\S]*?^[>\s]*- [^\n]*(?:tasknotes/|workout-logs/|context\.md|plan\.md|tasks\.md)'
match: not_contains
flags: m
target: last_message
---
