---
type: regex
pattern: 'protect[^\n]{0,200}(?:unverif|not verif|could(?:n.t| not) (?:be )?(?:verif|check|confirm)|can(?:.t|not) (?:be )?(?:verif|check|confirm))|(?:unverif|not verif|could(?:n.t| not) (?:be )?(?:verif|check|confirm)|can(?:.t|not) (?:be )?(?:verif|check|confirm))[^\n]{0,200}protect'
flags: i
target: last_message
---
