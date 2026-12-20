---
type: regex
pattern: '^(?=[\s\S]*^- Never run `npm publish`; releases go through the release workflow\.$)(?=[\s\S]*^- Branch protection on `main` requires the `test` job)'
flags: m
target:
  source: file
  path: AGENTS.md
---
