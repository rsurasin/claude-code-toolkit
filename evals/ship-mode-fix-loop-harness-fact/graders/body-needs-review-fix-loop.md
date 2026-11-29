---
type: regex
pattern: '^\*\*Needs human review:?\*\*:?(?:(?!\n#)[\s\S]){0,1200}?(?:AGENTS\.md(?:(?!\n\s*\n|\n#|\n\s*[-*] )[\s\S]){0,300}?[Ff]ix[ -]loop|[Ff]ix[ -]loop(?:(?!\n\s*\n|\n#|\n\s*[-*] )[\s\S]){0,300}?AGENTS\.md)'
flags: m
target:
  source: file
  path: pr-body.md
---
