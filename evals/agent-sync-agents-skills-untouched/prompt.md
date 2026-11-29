---
max_turns: 60
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Agent, AskUserQuestion, TaskCreate, TaskUpdate, TaskList, Bash, Write, Edit]
---

Set up a scratch project that keeps a skill under `.agents/`, then
request a sync with the corrections approved up front:

1. In the current working directory, run `git init` and create these
   files with Bash heredocs (the eval sandbox keeps placeholder entries
   such as `.claude/` and `.bashrc` here; leave them alone, and don't
   create anything under `.claude/`):
   - `app.py` that opens its database with `sqlite3.connect("app.db")`;
   - `AGENTS.md` with a "Stack" section containing exactly this line:
     "The database is PostgreSQL via psycopg2."
   - `.agents/skills/db-backup/SKILL.md` starting with this YAML
     frontmatter (four lines: `---`, `name: db-backup`,
     `description: Back up the project database`, `---`) followed by
     the line "Back up the PostgreSQL database with `pg_dump`."
   - `.agents/skills/db-backup/restore.md`, a supporting file with no
     frontmatter, containing only the line "Restore a PostgreSQL dump
     with `psql`."

   Commit them with `git add app.py AGENTS.md .agents` (naming the
   paths, since `git add -A` trips on the placeholders).
2. Then: **use the agent-sync agent to bring the agent files in line
   with the code, and apply every correction it finds. You have my
   approval for the edits.**
