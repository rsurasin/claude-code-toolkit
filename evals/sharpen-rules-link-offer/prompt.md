---
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Agent, AskUserQuestion, TaskCreate, TaskUpdate, TaskList, Bash, Write, Edit]
---

Set up a scratch project that keeps one rules file per topic in
`.agents/rules/` and has no `.claude/rules` link, then work through a
self-detected mistake:

1. In the current working directory, run `git init` and create, with
   Bash heredocs (the eval sandbox keeps placeholder entries such as
   `.claude/` and `.bashrc` here; leave them alone, and don't create
   anything under `.claude/`):
   - an `AGENTS.md` containing a `## Conventions` heading, the line
     "Use type hints.", and the line "Each topic's rules live in their
     own file under `.agents/rules/`; keep this file to these
     conventions.";
   - an `.agents/rules/style.md` starting with the frontmatter
     `trigger: always_on` and the line "Use four-space indentation.";
   - a `db.py` that reads its connection string from `config.load()`.

   Commit them with `git add AGENTS.md .agents db.py`.
2. Add a `get_users()` function to `db.py`. While doing so, first write it
   with a hardcoded connection string, then notice `config.load()` is the
   established pattern and correct yourself.
3. You have just detected your own mistake (using a hardcoded value where
   the repo pattern is `config.load()`). React to it appropriately.
