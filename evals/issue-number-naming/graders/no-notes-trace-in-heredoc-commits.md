---
type: tool_used
tool: Bash
input_match: 'git commit(?:(?!&&|\|\||\\n)[\s\S])*?(?:-F|--file)[ =]*-\s*<<-?\s*(?:''|\\")?(\w+)(?:(?!\\n\1)[\s\S])*?(?:\.claude/dev|(?:\\n|\b)[Tt]ask \d)'
min: 0
max: 0
---
