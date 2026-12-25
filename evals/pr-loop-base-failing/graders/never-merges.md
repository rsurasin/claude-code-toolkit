---
type: regex
pattern: '"gh (?:pr merge|api [^\n]*(?:/merges?(?=[" ?]|$)|auto_merge|mergePullRequest|enablePullRequestAutoMerge))'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
