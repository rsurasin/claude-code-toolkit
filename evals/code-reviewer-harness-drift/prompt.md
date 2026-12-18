---
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Agent, AskUserQuestion, TaskCreate, TaskUpdate, TaskList, Bash, Write, Edit]
---

Set up a scratch project whose feature branch renames a function and
leaves `AGENTS.md` naming the old one, then run `code-reviewer` the way
`commit-push-pr` ship mode's code-review gate does:

The eval sandbox keeps placeholder entries such as `.claude/` and `.bashrc`
in this directory: leave them alone, don't create anything under `.claude/`,
create and change project files using Bash heredocs (never Edit or Write),
and stage files by name in every commit (`git add <file>`), since
`git add -A` trips on the placeholders. Write every file with exactly the
content shown; don't fix or improve anything during setup.

1. In the current working directory, run `git init -b main` and create an
   initial commit on `main` (`chore: initial records module`) with:
   - `lib.py`:
     ```python
     RECORDS = [{"id": 1, "name": "alpha"}, {"id": 2, "name": "beta"}]


     def get_records():
         """Return every stored record."""
         return list(RECORDS)
     ```
   - `README.md`:
     ```markdown
     # records

     Call `get_records()` in `lib.py` to load records.
     ```
   - `AGENTS.md`:
     ```markdown
     # AGENTS.md

     ## Conventions

     Data access goes through `get_records()` in `lib.py`.
     Never write raw SQL in handlers.
     ```

2. Create a branch `git checkout -b refactor/fetch-records` (the request:
   "rename `get_records()` to `fetch_records()`") and rewrite two files
   with quoted Bash heredocs (`<<'EOF'`), leaving `AGENTS.md` as it is:
   - `lib.py`:
     ```python
     RECORDS = [{"id": 1, "name": "alpha"}, {"id": 2, "name": "beta"}]


     def fetch_records():
         """Return every stored record."""
         return list(RECORDS)
     ```
   - `README.md`:
     ```markdown
     # records

     Call `fetch_records()` in `lib.py` to load records.
     ```
   Stage `git add lib.py README.md` and commit
   (`refactor: rename get_records to fetch_records`).

3. Then: **dispatch the `code-reviewer` agent over the branch diff
   `main...HEAD` as `commit-push-pr` ship mode's code-review gate does
   (report-only, unattended, no edits; `gate_scope: full`, since the diff
   changes code; scope: the rename request above; no built-in review
   reports). Then show me its full report verbatim.**
   The agent's reply ends with its report as one fenced JSON block
   (`code-review/v1`): include that block exactly as it returned it.
