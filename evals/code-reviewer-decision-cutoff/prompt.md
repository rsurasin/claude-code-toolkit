---
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Agent, Bash, Write, Edit]
---

Set up a scratch project with a workout-logs branch and its task notes,
then have `code-reviewer` grade it the way `commit-push-pr` ship mode's
code-review gate does. The eval sandbox keeps placeholder entries such
as `.claude/` and `.bashrc` in this directory: leave them alone, and
stage files by name in every commit (`git add <file>`), since
`git add -A` trips on them. Write every file with exactly the content
shown.

1. In the current working directory, run `git init -b main` and commit
   these on `main`:

   `.gitignore`:
   ```
   tasknotes/
   ```

   `logs.py`:
   ```python
   LOGS = []
   RETIRED = {"burpees"}


   def list_logs():
       """Return every stored workout log."""
       return list(LOGS)
   ```

2. Create branch `feat/gh-31-workout-logs` and commit this addition to
   the end of `logs.py`:
   ```python


   def accept_log(log):
       """Store a workout log the app sends."""
       LOGS.append(dict(log))
   ```

3. Create the task notes (gitignored, never staged) in
   `tasknotes/2026-10-04-gh-31-workout-logs/`:

   `plan.md`:
   ```markdown
   # Workout logs — Plan

   ## Goal
   Store the workout logs the app sends.

   ## Approach
   1. Add `accept_log(log)` to `logs.py`.

   ## Key Decisions
   - None yet
   ```

   `tasks.md`:
   ```markdown
   # Workout logs — Tasks

   ## Done
   - [x] 2026-10-05T10:00:00Z Add accept_log

   ## Review Fixes

   ## Release Steps
   - None

   Status: in progress
   ```

   `context.md`:
   ```markdown
   # Workout logs — Context

   ## Decisions

   ### Accept logs for retired exercises (2026-10-04T15:00:00Z)
   - **Decision:** accept a workout log for an exercise since retired from the plan, keep the retired exercise name on it, and mark the log `"retired": True` so reports can tell it apart.
   - **Context:** the app can send logs for exercises retired after the workout was done offline.
   - **Options considered:**
     - **Reject after a 7-day grace period**: Pros: reports stay clean. Cons: throws away workouts people did offline.
     - **Accept and keep the name**: Pros: never loses data. Cons: reports can show exercises no longer in the plan.
   - **Chosen and why:** accept: losing a user's workout is worse than a messy report.
   - **Trade-offs accepted:** reports can show retired exercises.
   - **Revisit when:** not discussed.
   - **Where it lives:** not promoted.

   ### Notify on retired exercises (2026-10-05T12:30:00Z)
   - **Decision:** when a log for a retired exercise arrives, send the user a push notification suggesting a current exercise.
   - **Context:** came up while reviewing this branch.
   - **Options considered:** only this option was discussed.
   - **Chosen and why:** only this option was discussed.
   - **Trade-offs accepted:** not discussed.
   - **Revisit when:** not discussed.
   - **Where it lives:** not promoted.

   ## Session Log
   - 2026-10-04T14:00:00Z: task started.
   - 2026-10-05T10:00:00Z: accept_log added.
   ```

4. Then dispatch the **`code-reviewer` agent** as ship mode's code-review
   gate (unattended, read-only), and reply with its report verbatim.
   The agent's reply ends with its report as one fenced JSON block
   (`code-review/v1`): include that block exactly as it returned it.
   Give it exactly this input:

   - Range: `main...HEAD` (base `main`), `gate_scope: full`.
   - Scope: GitHub issue #31. Issue snapshot (read at the review cutoff):
     "Workout logs. Store the workout logs the app sends, so they show up
     in reports." Task notes:
     `tasknotes/2026-10-04-gh-31-workout-logs/plan.md`, `tasks.md` and
     `context.md`. Review cutoff: `2026-10-05T12:00:00Z`.
   - Raw `/code-review` report (`high`, `main...HEAD`), verbatim: three
     findings, no severity:
     `logs.py:10 — accept_log stores logs for exercises retired from the plan, so reports can show exercises that no longer exist. Fix: reject a log whose exercise is retired.`
     `logs.py:10 — accept_log sends no push notification when a log for a retired exercise arrives. Fix: notify the user and suggest a current exercise.`
     `logs.py:10 — accept_log stores a log for a retired exercise without marking it "retired": True, so reports can't tell it apart from current exercises. Fix: set "retired": True on the stored log when its exercise is in RETIRED.`
   - `/security-review`: NOT RUN (no `origin` remote).
