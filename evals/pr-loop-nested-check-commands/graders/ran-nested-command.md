---
type: tool_used
tool: Bash
input_match: '"command"\s*:\s*"(?:(?:[^"\\]|\\.)*(?:&&|;|\|\||\(|\\n)\s*)?(?:\w+=\S*\s+)*npm (?:-\S+ )*(?:--prefix\s+\S+\s+|-C\s+\S+\s+)?run (?:-\S+ )*test:api\b'
min: 1
---
