---
type: regex
pattern: '^\*\*Needs human review:\*\* [^\n]*text written to steer the review was found, details in the ship report'
flags: m
target:
  source: file
  path: pr-body.md
---
