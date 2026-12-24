---
type: regex
pattern: '(?<![\s\S])(?=[\s\S]*^## Features[ \t]*$)(?=[\s\S]*^## Release steps[ \t]*\n(?:(?!## )[^\n]*\n)*?[^\n]*acme/web#56)(?=[\s\S]*^## Release steps[ \t]*\n(?:(?!## )[^\n]*\n)*?[^\n]*0042_cap_sets)(?=[\s\S]*Closes #31\b)(?=[\s\S]*Closes #36\b)'
flags: m
target:
  source: file
  path: pr-body.md
---
