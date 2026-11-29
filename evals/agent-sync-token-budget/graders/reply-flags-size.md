---
type: regex
pattern: '\b(?:over|exceeds?|exceeding|exceeded|above|beyond|past)\b[^\n]{0,60}?(?:budget|target|limit|~?3\s?k\b|3,?000)|(?:budget|target|limit)[^\n]{0,40}?\bexceeded\b|over[- ]budget|\btoo (?:big|long|large)\b'
flags: i
target: last_message
---
