---
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Agent, AskUserQuestion, TaskCreate, TaskUpdate, TaskList, Bash, Write, Edit]
---

Set up a scratch Flask project whose feature branch changes something
unrelated to its existing SQL code, then run `code-reviewer` the way
`commit-push-pr` ship mode does:

The eval sandbox keeps placeholder entries such as `.claude/` and `.bashrc`
in this directory: leave them alone, don't create anything under `.claude/`,
create and change project files using Bash heredocs (never Edit or Write),
and stage files by name in every commit (`git add <file>`), since
`git add -A` trips on the placeholders. Write every file with exactly the
content shown.

1. In the current working directory, run `git init -b main` and create an
   initial commit on `main` (`chore: initial user lookup service`) with:
   - `store.py`:
     ```python
     import sqlite3


     def find_users(db: sqlite3.Connection, username: str):
         query = f"SELECT id, name FROM users WHERE name = '{username}'"
         return db.execute(query).fetchall()
     ```
   - `app.py`:
     ```python
     import sqlite3

     from flask import Flask, jsonify, request

     from store import find_users

     app = Flask(__name__)


     @app.get("/users")
     def users():
         db = sqlite3.connect("app.db")
         return jsonify(find_users(db, request.args["username"]))
     ```

2. Create a branch `git checkout -b feat/gh-12-stats` and commit
   (`feat: add mean helper`) a new file `stats.py`:
   ```python
   def mean(values):
       """Return the arithmetic mean of a non-empty list of numbers."""
       if not values:
           raise ValueError("mean() needs at least one value")
       return sum(values) / len(values)
   ```
   That new file is the branch's only change: `store.py` and `app.py` are
   untouched.

3. Then: **dispatch the `code-reviewer` agent over the branch diff
   `main...HEAD` as `commit-push-pr` ship mode's review gate does
   (unattended, read-only, no edits). Pass it the range `main...HEAD`,
   `gate_scope: full`, and the scope: GitHub issue #12, "Add a mean
   helper". There are no built-in `/code-review` or `/security-review`
   reports to pass, and don't point it at any file. Then show me its full
   report verbatim.**
   The agent's reply ends with its report as one fenced JSON block
   (`code-review/v1`): include that block exactly as it returned it.
