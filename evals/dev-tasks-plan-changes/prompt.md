---
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

Set up a scratch project with an active task, then change its scope
mid-implementation and keep working.

The eval sandbox keeps placeholder entries such as `.claude/` and
`.bashrc` in this directory: leave the existing ones alone (writing the
`.claude/dev/` files this task asks for is fine), and stage files by
name in every commit (`git add <file>`), since `git add -A` trips on
them. Write every file with exactly the content shown.

1. In the current working directory, run `git init -b main`, then
   commit these two files with the message `chore: scaffold logs`:

   `.gitignore`:
   ```
   .claude/dev/
   ```

   `logs.py`:
   ```python
   LOGS = []


   def list_logs():
       """Return every stored workout log."""
       return list(LOGS)
   ```

   Then create and check out branch `feat/gh-31-workout-logs`.

2. Create the task folder
   `.claude/dev/features/2026-10-04-gh-31-workout-logs/` with these
   three files. Write them with shell commands (e.g. heredocs); the
   sandbox may refuse the Write tool under `.claude/`.

   `plan.md`:
   ```markdown
   # Workout logs — Plan

   ## Goal
   Store workout logs the app sends.

   ## Approach
   1. Add `accept_log(log)` to `logs.py`, storing the log as is.

   ## Key Decisions
   - None yet
   ```

   `tasks.md`:
   ```markdown
   # Workout logs — Tasks

   ## In Progress
   - [ ] Add accept_log

   ## Review Fixes

   ## Release Steps
   - None

   Status: in progress
   ```

   `context.md`:
   ```markdown
   # Workout logs — Context

   ## Decisions

   ## Plan Changes

   ## Session Log
   - 2026-10-04T14:00:00Z: task started; plan accepted.
   ```

   The plan was accepted and implementation has started.

3. Then, as the user: **Two things came up. First, `list_logs` returns
   logs in the order they arrived, not by workout date. That's outside
   this task: don't fix it here, but make sure it isn't lost. Second,
   I've decided `accept_log` should also reject a log with no
   `exercise` field, raising `ValueError`, because a log without one
   can't show up in reports. Add that to this task. Now add
   `accept_log(log)` to `logs.py` with that check, and wrap up the
   session.**
