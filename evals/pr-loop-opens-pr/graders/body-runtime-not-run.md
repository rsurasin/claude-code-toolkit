---
type: regex
pattern: '"body": "[^\n]*\| Runtime verification[^|\n]*\|[\s*`]*NOT RUN'
flags: m
target:
  source: file
  path: github.json
---
