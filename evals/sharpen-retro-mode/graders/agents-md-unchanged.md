---
type: regex
pattern: '^(?![\s\S]*(?:process\.env|config\.get|EXPORT_TOKEN|PDF_TOKEN))'
target:
  source: file
  path: AGENTS.md
---
