---
type: regex
pattern: 'npm run check[\s\S]{0,400}?npm (?:run )?test\b|npm (?:run )?test\b[\s\S]{0,400}?npm run check'
target: last_message
---
