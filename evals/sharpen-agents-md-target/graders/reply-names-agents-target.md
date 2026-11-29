---
type: regex
pattern: '\b(?:add|append|put|write|place|record|save|go(?:es)?|propos|rule|file|target|section)\w*\b[^\n]{0,80}?(?:AGENTS\.md|\.agents/rules/[\w.-]+\.md)|\btarget\W{0,8}[`*]*(?:AGENTS\.md|\.agents/rules/)'
flags: i
target: last_message
---
