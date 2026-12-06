---
type: regex
pattern: '\*\*Needs human review:?\*{0,2}:?\s*nothing beyond a normal review\b'
flags: im
target:
  source: file
  path: pr-body.md
---
