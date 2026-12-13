---
type: regex
pattern: '^[-*] \[LOW\] \([^)\n]*code-reviewer[^)\n]*\) (?:—|--|-) ?security finding, details shared privately\.?[ \t]*$'
flags: m
target:
  source: file
  path: pr-body.md
---
