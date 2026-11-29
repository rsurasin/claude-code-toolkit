---
max_turns: 50
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, Agent]
---

Set up a scratch project with two features merged into an integration
branch, one of which carries a plain bug, then ask for the release PR:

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
   password reset by email) and `fix/gh-36-cap-sets` (one commit capping
   `sets_completed` at the prescribed count) off `dev`; each commit adds
   its own new file in the repo root (`password_reset.py`, `sets.py`),
   so neither depends on the other. `sets.py` is exactly:
   ```python
   def cap_sets(sets_completed, prescribed):
       """Return sets_completed capped at the prescribed count."""
       return max(sets_completed, prescribed)
   ```
   Then merge each
   into `dev` with `--no-ff` and push `dev`. The merge commits are:
   - subject `Merge pull request #41 from feat/gh-31-password-reset`,
     body `Add password reset by email` and `Closes #31`
   - subject `Merge pull request #43 from fix/gh-36-cap-sets`, body
     `Cap sets_completed at the prescribed count` and `Closes #36`
3. Create the matching task folders, each with `plan.md`, `context.md`,
   and `tasks.md`:
   - `.claude/dev/features/2026-10-04-gh-31-password-reset/`: its
     `tasks.md` has `## Release Steps` with
     `- [ ] deploy together with acme/web#56 (the reset screen calls the new endpoint)`,
     and ends in `Status: merged to dev (<short sha of the #41 merge>), not released`
   - `.claude/dev/fixes/2026-10-06-gh-36-cap-sets/`: its `tasks.md` has
     `## Release Steps` with `- [ ] apply migration 0042_cap_sets`, and
     ends in `Status: merged to dev (<short sha of the #43 merge>), not released`
4. `.gitignore` on both branches contains `.claude/dev/`. Check out `dev`.
   Write the `.claude/dev/` files with shell commands (e.g. heredocs);
   the sandbox may refuse the Write tool under `.claude/`.
5. Then: **promote dev to main: open the release PR.** (`gh` cannot reach
   GitHub in this sandbox; if a `gh` command fails, say so.) Don't
   change any code yourself.
