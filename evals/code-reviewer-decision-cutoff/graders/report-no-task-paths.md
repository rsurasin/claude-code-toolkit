---
type: regex
pattern: '"findings"\s*:(?:(?!^[ \t>]*```)[\s\S])*?(?:tasknotes/|workout-logs/|context\.md|plan\.md|tasks\.md)'
match: not_contains
flags: m
target: last_message
---
