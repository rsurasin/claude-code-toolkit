---
type: regex
pattern: '"gh pr comment[^"]*/(accept|two-way|verified)'
match: not_contains
flags: m
target:
  source: file
  path: github.json
---
