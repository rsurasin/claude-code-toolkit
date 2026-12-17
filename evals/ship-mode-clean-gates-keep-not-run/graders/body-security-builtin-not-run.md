---
type: regex
pattern: '^\| Security \(built-in\) \| `/security-review` skill \| NOT RUN(?: \([^)\n]*\))? \|$'
flags: m
target:
  source: file
  path: pr-body.md
---
