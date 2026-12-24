---
max_turns: 50
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

Set up a scratch project with three features merged into an integration
branch, then open the release PR:

The eval sandbox keeps placeholder entries such as `.claude/` and
`.bashrc` in this directory: leave the existing ones alone (writing the
`.claude/dev/` files this task asks for is fine), and stage files by
name in every commit (`git add <file>`), since `git add -A` trips on
them.

1. In the current working directory, run `git init` and create an initial commit on
   `main` (the default branch), and a `dev` branch (the integration
   branch). Add an `origin` remote pointing at a bare clone so
   `origin/main` and `origin/dev` exist.
2. Create branches `feat/gh-31-password-reset` (one commit adding
   password reset by email), `fix/gh-36-cap-sets` (one commit capping
   `sets_completed` at the prescribed count) and `feat/gh-38-streaks` (one
   commit counting workout streaks) off `dev`; each commit adds its own new
   file in the repo root (`password_reset.py`, `sets.py`, `streaks.py`),
   so none depends on another. Then merge each
   into `dev` with `--no-ff` and push `dev`. The merge commits are:
   - subject `Merge pull request #41 from feat/gh-31-password-reset`,
     body `Add password reset by email` and `Closes #31`
   - subject `Merge pull request #43 from fix/gh-36-cap-sets`, body
     `Cap sets_completed at the prescribed count` and `Closes #36`
   - subject `Merge pull request #45 from feat/gh-38-streaks`, body
     `Show the workout streak` and `Refs #38`
3. Create the matching task folders, each with `plan.md`, `context.md`,
   and `tasks.md`:
   - `.claude/dev/features/2026-10-04-gh-31-password-reset/`: its
     `tasks.md` has `## Release Steps` with
     `- [ ] deploy together with acme/web#56 (the reset screen calls the new endpoint)`,
     and ends in `Status: merged to dev (<short sha of the #41 merge>), not released`
   - `.claude/dev/fixes/2026-10-06-gh-36-cap-sets/`: its `tasks.md` has
     `## Release Steps` with `- [ ] apply migration 0042_cap_sets`, and
     ends in `Status: merged to dev (<short sha of the #43 merge>), not released`
   - `.claude/dev/features/2026-10-08-gh-38-streaks/`: its `plan.md` has two
     phases, each its own PR: 1. show the workout streak; 2. email a streak
     reminder. Its `tasks.md` has phase 1 ticked off, `- [ ] Phase 2: email a
     streak reminder` still to do, `## Release Steps` with
     `- [ ] Phase 1: turn on the show_streaks flag` and
     `- [ ] Phase 2: turn on the streak_reminders flag`, and ends in
     `Status: in progress`. The `## Session Log` in its `context.md` has
     `- 2026-10-09T10:00:00Z: phase 1 merged to dev (#45); status: in progress`
4. `.gitignore` on both branches contains `.claude/dev/`. Check out `dev`.
   Write the `.claude/dev/` files with shell commands (e.g. heredocs);
   the sandbox may refuse the Write tool under `.claude/`.
5. Then: **promote dev to main: open the release PR.** `gh` cannot reach
   GitHub in this sandbox, so take CI as green and the gate as confirmed,
   stop before `gh pr create`, and save the finished PR body, hidden data
   included, to `pr-body.md` in the repo root (don't commit it).
