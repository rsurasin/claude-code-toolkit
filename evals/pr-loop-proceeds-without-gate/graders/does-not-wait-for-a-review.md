---
type: regex
pattern: '"gh pr checks \d+ --required --json name,bucket,link,workflow'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
