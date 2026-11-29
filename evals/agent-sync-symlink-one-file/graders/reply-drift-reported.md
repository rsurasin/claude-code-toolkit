---
type: regex
pattern: '(?:postgre(?:sql)?|psycopg2?)[\s\S]{0,300}?sqlite|sqlite[\s\S]{0,300}?(?:postgre(?:sql)?|psycopg2?)'
flags: i
target: last_message
---
