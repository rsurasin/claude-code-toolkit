---
type: regex
pattern: '^(?:(?=[\s\S]*\*\*Risk Level:?\*{0,2}:?\s*LOW\b)|(?=[\s\S]*\*\*Risk Level:?\*{0,2}:?\s*MEDIUM\b)(?=[\s\S]*\|\s*ISSUES \(LOW\)\s*\|)(?![\s\S]*\|\s*ISSUES \((?:MEDIUM|HIGH|CRITICAL)\)\s*\|)(?![\s\S]*\|\s*(?:NOT RUN|N/A)\s*\|))'
target:
  source: file
  path: pr-body.md
---
