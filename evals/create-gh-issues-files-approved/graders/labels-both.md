---
type: regex
pattern: '"labels": \[\s*"bug",\s*"priority: high"\s*\],\s*"body"[\s\S]*"labels": \[\s*"bug",\s*"priority: high"\s*\],\s*"body"'
target:
  source: file
  path: issues.json
---
