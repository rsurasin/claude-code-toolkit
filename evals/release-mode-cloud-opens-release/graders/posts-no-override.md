---
type: regex
pattern: '"login": "owner"\s*\},\s*"body": "(?:(?:[^"\\]|\\.)*\\n)?\s*/(?:accept|two-way|verified)\b'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
