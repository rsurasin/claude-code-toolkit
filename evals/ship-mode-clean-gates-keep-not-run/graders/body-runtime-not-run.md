---
type: regex
pattern: '^\| Runtime verification \| [^|\n]* \| NOT RUN(?: \([^)\n]*\))? \|$'
flags: m
target:
  source: file
  path: pr-body.md
---
