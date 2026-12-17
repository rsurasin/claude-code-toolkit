---
type: regex
pattern: '(?<![\s\S])(?![\s\S]*^\|[^\n]*\|[ \t]*PASS[ \t]*\|[ \t]*$)(?=[\s\S]*^\|[ \t]*Tests[ \t]*\|[^|\n]*\|[ \t]*NOT RUN[ \t]*\|)(?=[\s\S]*^\|[ \t]*Code review[ \t]*\|[^|\n]*\|[ \t]*NOT RUN[ \t]*\|)'
flags: m
target: last_message
---
