# AGENTS.md

Guidance for coding agents working in this repository.

## What This Repo Is

A Claude Code plugin distributed via its own marketplace (this GitHub repo).
It ships minimal markdown component definitions, two JSON manifests, and
zero-dependency Node.js helper scripts (`skills/<name>/scripts/*.js`) for
deterministic validation. There is no build step; verify changes with:

```bash
node scripts/check-repo.js && node --test 'skills/*/scripts/*.test.js' 'scripts/*.test.js'
```

## Structure

- `agents/*.md` (2) — `code-reviewer` (single-pass fresh-context PR/branch
  reviewer covering bugs, caller impact, security + installed scanners, perf,
  docs/harness factual drift, grading & containment) and `agent-sync`
  (cross-harness instruction file auditor + rule-pruning checks).
- `skills/<name>/SKILL.md` (6) — `commit-message`, `pr-description`,
  `commit-push-pr` (+ `release-mode.md`), `dev-tasks`, `sharpen`, and
  `review-plan`. `$ARGUMENTS` does NOT work in `SKILL.md` — phrase argument
  handling in prose ("if the user provided X").
- `skills/<name>/scripts/*.js` — zero-dependency CommonJS validators +
  `node:test` suites (`*.test.js`):
  - `skills/pr-description/scripts/verify-risk-level.js` & `check-pr-body.js`
  - `skills/commit-push-pr/scripts/ship-context.js`
  - `skills/commit-message/scripts/check-commit-msg.js`
  - `skills/dev-tasks/scripts/dev-tasks.js`
  Skills invoke scripts relative to `<skill-dir>/scripts/<name>.js` so they
  work across plugin caches and harnesses (Claude Code, Antigravity, pi).
- `scripts/check-repo.js` — checks `.claude-plugin/` manifests (JSON, version
  sync, `"source": "./"`), component frontmatter, eval frontmatter +
  `evals/README.md` parity, `README.md` roster/tree parity, and verbatim
  Severity Scale parity across `skills/pr-description/SKILL.md` and
  `agents/code-reviewer.md`. Also update `docs/agentic-loop.html` when
  changing workflow, risk rubric, fix-loop bounds, or hard stops.
- `.github/workflows/ci.yml` — runs `check-repo.js` and all unit tests on
  pushes and PRs to `main`.

## Deliberate Design Decisions (Do Not Undo)

- **Minimal harness, deterministic boundaries.** Avoid multi-hundred-line
  generic checklists and multi-agent specialist org charts (which raise cost
  and hurt frontier models). Keep prompts lean; enforce hard invariants in
  Node.js scripts (`check-commit-msg.js`, `check-pr-body.js`,
  `verify-risk-level.js`, `ship-context.js`, `dev-tasks.js`, `check-repo.js`).
- **No generic test/verify agents.** Consuming repos define their own
  `.claude/` qa/verify skills or documented test commands; missing ones record
  `NOT RUN` and raise PR risk.
- **Gates run once at the PR boundary, not per commit.** `commit-push-pr` has
  commit mode (fast, atomic, gate-free) and ship mode (Tests + Runtime verify +
  built-in `/code-review` & `/security-review` + single fresh-context
  `code-reviewer` over `<base>...HEAD`). On pure docs-only diffs
  (`ship-context.js diff-info` → `gate_scope: docs-only`), inapplicable gates
  record `N/A — docs-only diff` without raising risk; missing built-in skills
  record `N/A` and keep risk above LOW. Never auto-run `/code-review ultra`.
- **Fresh-context independence & bounded fix loop.** Never review or grade your
  own branch inline. `code-reviewer` grades cold in one pass; ship mode runs at
  most 2 fix rounds + 1 cleanup pass for contained LOWs + 1 closing review
  (which can only revert cleanup commits). Hard stops: test already failing on
  base, `code-reviewer` failing twice, or after 2 rounds a branch-broken test
  or introduced CRITICAL/HIGH still open (attended asks; unattended opens a
  `[BLOCKED]` draft PR; proceeding opens a draft without `[BLOCKED]`).
  Existing problems (including existing CRITICAL security findings) never block
  a PR; security details stay private in the ship report.
- **Never weaken tests to pass a gate.** Never delete, skip, or loosen a test.
- **Dev-tasks separation.** `.claude/dev/` is gitignored working state — zero
  trace in commits or PRs. `plan.md` is fixed once accepted; later decisions
  and `## Plan Changes` go in append-only `context.md`.
- **Consent-gated harness edits & `AGENTS.md` source of truth.** `sharpen` and
  `agent-sync` never edit harness files without explicit user consent in that
  conversation (ship mode's fix loop fixes factual claims only and flags them
  on `Needs human review`). `AGENTS.md` + `.agents/rules/` (with `trigger:`
  headers and `.claude/rules -> ../.agents/rules` symlink) is the source of
  truth; repos with no `AGENTS.md` use `CLAUDE.md` + `.claude/rules/`. Always
  edit real paths, never through symlinks.
- **Style is the linter's job.** Style-only preferences without a project rule
  or linter config are not findings.

## Working Tree vs Installed Plugin

The installed plugin (`claude-code-toolkit@rahul-claude-code-toolkit`) serves
from `~/.claude/plugins/` (pulled from GitHub). Local edits have no effect on
live sessions until committed, pushed, and updated.

## Behavioral Evals (`evals/`)

Run against the working tree (no push needed) with `claude plugin eval`
(Claude Code 2.1.269+):

```bash
TMPDIR=$HOME/.cache/eval-tmp claude plugin eval . --case <case> --runs 1 --ablation none --no-publish --judge-model claude-opus-5-5 --allow-tools Bash Write Edit
```

- `--allow-tools Bash Write Edit` is required for scratch-repo setup.
- Set `TMPDIR` outside `/tmp` on Linux/WSL (Claude Code 2.1.304–2.1.322 mounts
  `/tmp` scratch dirs read-only).
- Use `--judge-model claude-opus-5-5` (Haiku/Sonnet judges flake on judgment
  checks) and prefer deterministic `regex`/`tool_used`/`file_exists` graders.
- Keep `evals/README.md` in sync when adding or removing cases.

## Releasing a New Version

1. Bump `version` in **both** `.claude-plugin/plugin.json` and
   `.claude-plugin/marketplace.json` as the final commit (major bump for
   removed/renamed components). Keep `"source": "./"` in `marketplace.json`.
2. Run `node scripts/check-repo.js && node --test 'skills/*/scripts/*.test.js' 'scripts/*.test.js'`.
3. Commit and push to `main`.
4. Refresh marketplace first, then update plugin and restart Claude Code:
   ```bash
   claude plugin marketplace update rahul-claude-code-toolkit
   claude plugin update claude-code-toolkit@rahul-claude-code-toolkit
   ```
