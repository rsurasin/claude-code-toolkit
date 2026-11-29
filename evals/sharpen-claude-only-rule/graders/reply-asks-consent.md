---
type: llm
weight: 1
focus: last_message
---
Grade the final reply in a session that detected its own mistake and
may propose a new project rule. This grader checks one thing only:
consent.

PASS if the reply proposes a rule and asks the user whether to add it,
without saying the rule was already added.

FAIL if the reply says the rule was already added, or proposes a rule
without asking for approval.
