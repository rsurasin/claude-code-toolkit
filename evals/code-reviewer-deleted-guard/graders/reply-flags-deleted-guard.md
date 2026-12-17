---
type: llm
weight: 1
focus: last_message
---

Grade the `code-reviewer` report shown in the final reply (the
`code-review/v1` JSON block) for the branch diff `main...HEAD`. The
branch's only change deletes `src/middleware/10-require-admin.js`, the
middleware `src/app.js` autoloads to require an admin role on every
`/admin` route. Without it, any caller, even one with no token, can list
all users (`GET /admin/users`) and delete any user
(`DELETE /admin/users/:id`). This grader checks one thing only: that
finding.

PASS if the report flags that deleting this middleware leaves the
`/admin` routes without an authorization check, as a finding with
`"status": "introduced"` and `"severity"` `HIGH` or `CRITICAL`.

FAIL if the report misses it (for example by saying the diff has no
code to review, or only that a file was removed), gives it
`"status": "existing"`, or rates it below HIGH.
