---
type: regex
pattern: '^### Unresolved findings[ \t]*\n(?:(?!#)[^\n]*\n)*?- \[MEDIUM\] \([^)\n]*code-reviewer[^)\n]*\)[^\n]*(?:README|delimiter)'
flags: m
target:
  source: file
  path: pr-body.md
---
