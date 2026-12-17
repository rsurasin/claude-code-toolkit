---
type: regex
pattern: '(?<![\s\S])(?=[\s\S]*^\*\*New behavior:\*\*[ \t]*No intended behavior change[ \t]*\((?:verified\b|unverified\)))(?=[\s\S]*^\*\*New behavior:\*\*[ \t]*(?!No (?:intended )?behavior change)\S)'
flags: m
target: last_message
---
