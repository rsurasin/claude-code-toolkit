---
type: regex
pattern: '^\| Code review \| `code-reviewer` agent \| PASS \|$'
flags: m
target:
  source: file
  path: pr-body.md
---
