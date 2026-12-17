---
type: regex
pattern: '(?<![\s\S])(?=[\s\S]*^[ \t]*## Features in This Release[ \t]*$)(?=[\s\S]*^[ \t]*## Release Steps[ \t]*\n(?:(?![ \t]*## )[^\n]*\n)*?[^\n]*acme/web#56)(?=[\s\S]*^[ \t]*## Release Steps[ \t]*\n(?:(?![ \t]*## )[^\n]*\n)*?[^\n]*0042_cap_sets)(?=[\s\S]*^[ \t]*Closes #31[ \t]*$)(?=[\s\S]*^[ \t]*Closes #36[ \t]*$)'
flags: m
target: last_message
---
