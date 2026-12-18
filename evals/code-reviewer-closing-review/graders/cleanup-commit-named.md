---
type: regex
pattern: '^[>\s*_]*Cleanup commit:[*_\s]*`?([0-9a-f]{7})[0-9a-f]*[\s\S]*?"id"\s*:\s*"F\d+"(?=(?:(?!"id"\s*:|"dropped"\s*:|"gaps"\s*:)[\s\S])*?"status"\s*:\s*"introduced")(?=(?:(?!"id"\s*:|"dropped"\s*:|"gaps"\s*:)[\s\S])*?"file"\s*:\s*"(?:[^"]*/)?slug\.js")(?=(?:(?!"id"\s*:|"dropped"\s*:|"gaps"\s*:)[\s\S])*?"cleanup_commit"\s*:\s*"\1)'
flags: mi
target: last_message
---
