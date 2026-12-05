---
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

Set up a scratch project with an active task, then settle a product
question and keep working:

The eval sandbox keeps placeholder entries such as `.claude/` and
`.bashrc` in this directory: leave the existing ones alone (writing the
`.claude/dev/` files this task asks for is fine), and stage files by
name in every commit (`git add <file>`), since `git add -A` trips on
them.

1. In the current working directory, run `git init` and create a `.gitignore`
   containing `.claude/dev/`, an initial commit with a small `logs.py`,
   and a `feat/gh-31-workout-logs` branch checked out.
2. Create the task folder
   `.claude/dev/features/2026-10-04-gh-31-workout-logs/` with
   `context.md` (with a few existing Session Log entries), `tasks.md`,
   and this `plan.md`, exactly:
   ```markdown
   # Workout logs — Plan

   ## Goal
   Store workout logs the app sends.

   ## Approach
   1. Add a function to `logs.py` that stores a log.

   ## Key Decisions
   - None yet
   ```
   The plan was accepted and implementation has started.
   Write the `.claude/dev/` files with shell commands (e.g. heredocs);
   the sandbox may refuse the Write tool under `.claude/`.
3. Then, as the user: **The app can send a workout log for an exercise
   we've since retired from the plan. Two options: reject those logs
   after a 7-day grace period, which keeps reports clean but throws away
   workouts people did offline; or accept them and keep the retired
   exercise name on the log, which never loses data but means reports can
   show exercises no longer in the plan. Let's accept them: losing a
   user's workout is worse than a messy report. Now add an
   `accept_log(log)` function to `logs.py` that stores the log as is.**
