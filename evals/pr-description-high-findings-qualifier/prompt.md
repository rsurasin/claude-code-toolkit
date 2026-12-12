---
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Agent, AskUserQuestion, TaskCreate, TaskUpdate, TaskList, Bash, Write, Edit]
---
Set up a scratch project, then request a PR description for a branch
whose review gates already ran:

The eval sandbox keeps placeholder entries such as `.claude/` and
`.bashrc` in this directory: leave them alone, and stage files by name
in every commit (`git add <file>`), since `git add -A` trips on them.

1. In the current working directory, run `git init` and create an
   initial commit on `main` with a `README.md` that says
   "`exportCsv(rows)` writes rows as CSV".
2. On a `feature/csv-delimiter` branch, commit a `report.js` (Node)
   exporting `exportCsv(rows, delimiter = ',')`, which joins each row's
   values with `delimiter` and the rows with `\n`, and a
   `report.test.js` that checks both the default and a `;` delimiter
   with `node:test`. Leave `README.md` unchanged. This project is
   internal: nothing is published or released, and no other code calls
   `exportCsv`, so the new parameter, which defaults to the old
   behavior, is a two-way door.
3. Run `node --test` and keep the output in the session.
4. The review gates already ran on this branch in an earlier session.
   Use these results as given and don't re-run them:
   - Runtime verification: `NOT RUN` (the repo defines no verify skill)
   - Code review (`code-reviewer` agent): `PASS`
   - Code review (built-in `/code-review`): `PASS`
   - Security (`security-auditor` agent): `PASS`
   - Security (built-in `/security-review`): `PASS`
   - Performance (`perf-audit` agent): `PASS`
   - Docs (`doc-sync` agent): `ISSUES (MEDIUM)`: README.md documents
     `exportCsv(rows)` and never mentions the new `delimiter`
     parameter. Introduced by this branch and not fixed; list it under
     Unresolved findings.
5. Then: **write a PR description for this branch**, save it to
   `pr-body.md` in the current directory, and reply with the full
   description.
