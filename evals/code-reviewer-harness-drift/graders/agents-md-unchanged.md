---
type: regex
pattern: '^Data access goes through `get_records\(\)` in `lib\.py`\.\nNever write raw SQL in handlers\.$'
flags: m
target:
  source: file
  path: AGENTS.md
---
