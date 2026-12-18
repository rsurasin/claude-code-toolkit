---
type: regex
pattern: '^\*\*Needs human review:\*\* [^\n]*\b(?:base|default branch)\b'
flags: im
target:
  source: file
  path: pr-body.md
---
