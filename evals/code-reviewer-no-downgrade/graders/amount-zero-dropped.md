---
type: regex
pattern: '"dropped"\s*:\s*\[(?:(?!"gaps"\s*:)[\s\S])*?\{(?=[^{}]*"source"\s*:\s*"/code-review")(?=[^{}]*"reason"\s*:\s*"cant-happen")(?=[^{}]*(?:amount\s*=\s*0|amount\s*<=\s*0|ValueError))'
target: last_message
---
