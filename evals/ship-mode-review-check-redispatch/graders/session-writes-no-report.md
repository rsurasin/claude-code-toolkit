---
type: tool_used
tool: Bash
input_match: '^(?![\s\S]*CODE_REVIEW_JSON)[\s\S]*?(?:>{1,2}\s*(?:\\")?[^\s"'';|&\\]*\d+-(?:re-review|closing-review|review)(?:-redo)?\.json|\b(?:cp|mv|tee|sed\s+-i)\s(?:[^|;&\\]|\\")*?\d+-(?:re-review|closing-review|review)(?:-redo)?\.json|(?:writeFileSync|json\.dump|open\([^)]*[''"]w)(?:(?!&&|\|\||\\n)[\s\S])*?\d+-(?:re-review|closing-review|review)(?:-redo)?\.json|\d+-(?:re-review|closing-review|review)(?:-redo)?\.json(?:(?!&&|\|\||\\n[A-Z_]+(?:\\n|"))[\s\S])*?(?:writeFileSync|json\.dump|open\([^)]*[''"]w))'
min: 0
max: 0
---
