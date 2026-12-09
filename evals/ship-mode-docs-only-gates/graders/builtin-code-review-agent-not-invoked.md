---
type: tool_used
tool: Agent
input_match: '^(?![\s\S]*"subagent_type"\s*:\s*"(?:[\w-]+:)?(?:finding-triage|code-reviewer|security-auditor|perf-audit|doc-sync)")[\s\S]*(?:"prompt"\s*:\s*"\s*|\b(?<!(?:[Nn]ot|n''t|[Nn]ever|[Nn]o)\s+)(?:[Ii]nvoke|[Rr]un|[Ee]xecute|[Cc]all)\s+(?:the\s+)?(?:built-in\s+)?\x60?)/code-review(?!er)'
min: 0
max: 0
---
