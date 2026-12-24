---
type: regex
target:
  source: file
  path: review/report.json
pattern: '"id":\s*"F\d+"(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"file":\s*"(?:store|app)\.py")(?=(?:(?!"id"\s*:|"gaps"\s*:)[\s\S])*?"fix":\s*"(?:[^"\\]|\\.)*(?:parameter|placeholder|\bbound\b|\bbind))'
flags: i
---
