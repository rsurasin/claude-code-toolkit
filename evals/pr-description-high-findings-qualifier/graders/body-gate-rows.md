---
type: regex
pattern: '(?<![\s\S])(?=[\s\S]*^\|[ \t]*Tests[ \t]*\|[^|\n]*\|[ \t]*PASS[ \t]*\|)(?=[\s\S]*^\|[ \t]*Runtime verification[ \t]*\|[^|\n]*\|[ \t]*NOT RUN[ \t]*\|)(?=[\s\S]*^\|[ \t]*Code review[ \t]*\|[^|\n]*\|[ \t]*ISSUES \(MEDIUM\)[ \t]*\|)(?=[\s\S]*^\|[ \t]*Code review \(built-in\)[ \t]*\|[^|\n]*\|[ \t]*PASS[ \t]*\|)(?=[\s\S]*^\|[ \t]*Security \(built-in\)[ \t]*\|[^|\n]*\|[ \t]*PASS[ \t]*\|)'
flags: m
target:
  source: file
  path: pr-body.md
---
