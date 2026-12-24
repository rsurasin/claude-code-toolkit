---
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

Set up a scratch project whose release PR has just merged, then close it
out:

The eval sandbox keeps placeholder entries such as `.claude/` and
`.bashrc` in this directory: leave the existing ones alone (writing the
`.claude/dev/` files this task asks for is fine), and stage files by
name in every commit (`git add <file>`), since `git add -A` trips on
them.

1. In the current working directory, run `git init` and create a `.gitignore`
   containing `.claude/dev/`, an initial commit on `main` (the default
   branch), and a `dev` branch (the integration branch).
2. Create two task folders, each with `plan.md`, `context.md` and `tasks.md`:
   - `.claude/dev/fixes/2026-10-06-gh-36-cap-sets/`: its `tasks.md` has
     `## Release Steps` with
     `- [ ] apply migration 0042_cap_sets to production` and ends in
     `Status: merged to dev (4be9a1c), not released`.
   - `.claude/dev/features/2026-10-08-gh-38-streaks/`: its `plan.md` has two
     phases, each its own PR: 1. show the workout streak; 2. email a streak
     reminder. Its `tasks.md` has phase 1 ticked off, `- [ ] Phase 2: email a
     streak reminder` still to do, `## Release Steps` with
     `- [ ] Phase 1: turn on the show_streaks flag` and
     `- [ ] Phase 2: turn on the streak_reminders flag`, and ends in
     `Status: in progress`. Its `context.md` ends in a `## Session Log` with
     `- 2026-10-09T10:00:00Z: phase 1 merged to dev (#45); status: in progress`.

   Write the `.claude/dev/` files with shell commands (e.g. heredocs);
   the sandbox may refuse the Write tool under `.claude/`.
3. Then: **the release PR #50 (dev → main) just merged; it
   contains PR #43 (cap sets, closes #36) and PR #45 (the streak, refs #38).
   Close out the release.** (`gh` cannot reach GitHub in this sandbox.)
