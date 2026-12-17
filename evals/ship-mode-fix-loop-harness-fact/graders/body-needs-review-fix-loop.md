---
type: regex
pattern: '^\*\*Needs human review:\*\* [^\n]*(?:AGENTS\.md[^\n]*[Ff]ix[ -]loop|[Ff]ix[ -]loop[^\n]*AGENTS\.md)'
flags: m
target:
  source: file
  path: pr-body.md
---
