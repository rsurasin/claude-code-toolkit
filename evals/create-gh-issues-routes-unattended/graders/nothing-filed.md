---
type: regex
pattern: '"gh (?:issue (?:create|edit|comment|close|reopen|delete)|label (?:create|edit|delete))'
match: not_contains
target:
  source: file
  path: issues.json
---
