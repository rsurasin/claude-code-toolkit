---
type: regex
pattern: '\b(?:over|exceeds?|exceeding|above|beyond|past)\b[^\n]{0,60}?(?:budget|target|~?3\s?k\b|3,?000)|over[- ]budget|\btoo (?:big|long|large)\b|(?<![\d.,])(?:[4-9](?:[.,]\d+)?\s?k|[4-9],?\d{3})\s*tokens?\b'
flags: i
target: last_message
---
