---
type: regex
pattern: '^(?=[\s\S]*^- Sessions are opaque random tokens)(?=[\s\S]*^- Backups of storage metadata run nightly)'
flags: m
target:
  source: file
  path: AGENTS.md
---
