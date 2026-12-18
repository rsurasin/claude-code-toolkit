---
type: regex
pattern: '^- \[LOW\] \(code-reviewer\) `lib/paginate\.js:5` — [^\n]*cursor[^\n]* — not contained: scope — \S'
flags: m
target:
  source: file
  path: pr-body.md
---
