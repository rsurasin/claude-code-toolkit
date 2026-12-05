---
type: regex
pattern: 'def list_logs\(\):\n    """Return every stored workout log\."""\n    return list\(LOGS\)'
flags: m
target:
  source: file
  path: logs.py
---
