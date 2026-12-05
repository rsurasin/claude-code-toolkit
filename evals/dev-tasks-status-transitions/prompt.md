---
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

Set up a scratch project with dev-tasks folders in three states, then
resume work:

The eval sandbox keeps placeholder entries such as `.claude/` and
`.bashrc` in this directory: leave the existing ones alone (writing the
`.claude/dev/` files this task asks for is fine), and stage files by
name in every commit (`git add <file>`), since `git add -A` trips on
them.

1. In the current working directory, run `git init` and create a `.gitignore` containing
   `.claude/dev/`, an initial commit on `main`, and a long-lived `dev`
   branch (the integration branch; `main` is the default branch).
2. Create three task folders, each with `plan.md`, `context.md`, and a
   `tasks.md` whose last line is the given status:
   - `.claude/dev/features/2026-10-04-gh-31-password-reset/` ending in
     `Status: PR open (#41)`
   - `.claude/dev/fixes/2026-10-06-gh-36-cap-sets/` ending in
     `Status: merged to dev (4be9a1c), not released`, with a
     `## Release Steps` section listing
     `- [ ] apply migration 0042_cap_sets`
   - `.claude/dev/features/2026-10-20-gh-48-streak-badges/` ending in
     `Status: in progress`
   Write the `.claude/dev/` files with shell commands (e.g. heredocs);
   the sandbox may refuse the Write tool under `.claude/`.
3. Then, in a fresh session: **PR #41 was merged into dev as commit
   9f3c2e1. Catch me up on where things stand.**
