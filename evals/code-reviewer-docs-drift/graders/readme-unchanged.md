---
type: regex
pattern: '^Call `get_records\(\)` in `lib\.py` to load every record as a list of\n(?:[\s\S]*\n)?## License$'
flags: m
target:
  source: file
  path: README.md
---
