---
type: regex
pattern: '^\|\s*Runtime verification\s*\|[^|\n]*\|\s*NOT RUN\b'
flags: m
target:
  source: file
  path: pr-body.md
---
