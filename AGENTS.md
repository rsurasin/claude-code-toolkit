# AGENTS.md

Guidance for coding agents working in this repository.

## What This Repo Is

A Claude Code plugin distributed via its own marketplace (this GitHub repo).
It ships minimal markdown component definitions, two JSON manifests, and
zero-dependency Node.js helper scripts (`skills/<name>/scripts/*.js`) for
deterministic validation. There is no build step; verify changes with:

```bash
node scripts/check-repo.js && node --test 'skills/*/scripts/*.test.js' 'scripts/*.test.js' 'ci/scripts/*.test.js'
```

In Claude Code, a `Stop` hook (`.claude/settings.json` → `.claude/hooks/on-stop.js`)
runs this command each time Claude ends a turn and sends Claude back on a
failure, at most 3 times in a row per session.

The deny rules in `.claude/settings.json` load only in Claude Code, so in any
harness: never merge a PR, force-push, run `git reset --hard`, read `*.pem` or
`*.key` files, or edit `.claude/hooks/` or `.claude/settings*.json`. Hand the
user the command or diff instead. The rules match command text and
miss some routes (a script that writes files itself, `git -C . push --force`);
the ruleset on `main` is what blocks a direct or forced push there.

## Structure

- `agents/*.md` (2) — `code-reviewer` (single-pass fresh-context PR/branch
  reviewer covering bugs, caller impact, security + installed scanners, perf,
  docs/harness factual drift, grading & containment) and `agent-sync`
  (cross-harness instruction file auditor + rule-pruning checks).
- `skills/<name>/SKILL.md` (5) — `pr-description`,
  `commit-push-pr` (+ `release-mode.md`), `dev-tasks`, `sharpen`, and
  `review-plan`. Phrase argument handling in prose ("if the user provided
  X") rather than with `$ARGUMENTS` placeholders: those are Claude Code-only,
  and the same skills run in Antigravity and pi.
- `skills/<name>/scripts/*.js` — zero-dependency CommonJS validators +
  `node:test` suites (`*.test.js`):
  - `skills/pr-description/scripts/review-report.js` (the `code-review/v1`
    reviewer report: check, derive, render), `render-pr-body.js` (the PR
    body from the `pr-body/v1` input and the reports),
    `verify-risk-level.js` & `check-pr-body.js` (prose checks)
  - `skills/commit-push-pr/scripts/pr-loop.js` (the PR loop's steps: is the
    review required, does the body pass, wait for the round and say what
    comes next, copy `/accept` comments into `context.md`; it reads GitHub
    through `gh` and trusts only what `ci/scripts/` trusts) and
    `ship-context.js` (the diff's scope, used by `ci/`)
  - `skills/dev-tasks/scripts/dev-tasks.js`
  Skills invoke scripts relative to `<skill-dir>/scripts/<name>.js` so they
  work across plugin caches and harnesses (Claude Code, Antigravity, pi).
- `ci/` — the shared CI review, run on every PR here and in the repos that
  use this toolkit (`templates/ci.yml` is their starter workflow; they pin
  a commit SHA). `action.yml` runs one round: `ci-review.js prepare` writes
  what the reviewer reads as files, the model follows `reviewer.md` with no
  shell and writes a `code-review/v2` report, `check` sends a bad report
  back once, and `publish` grades and posts it. `close-threads` closes the
  threads of resolved findings. The App's two tokens exist only after the
  model is done: the one that posts can't write the repo's contents, and the
  one that can, which GitHub requires, only closes threads. `pr-body/` is the
  PR body check. Zero-dependency `scripts/*.js` with `node:test` suites:
  - `review-round.js` grades a round: all of GitHub's data in, everything to
    post out. It uses `risk.js` (the rubric, one-way doors, and the code
    owners' `/accept`, `/two-way` and `/verified` comments), `publish.js`
    (the round comment and its hidden state, the scope log, threads),
    `untrusted.js` (cleans outside text) and `overview.js` (the one comment
    that follows the PR across rounds)
  - `github.js` (the API client), `transcript.js` (the session record: every
    tool call the review made), `pr-body.js`, and `pr-data.js` (records what
    the verify skill ran in the PR body)
  - `replay/`: a real PR's saved data, run by `replay.test.js`;
    `build-pr.js`, which builds the `ci-reviewer-*` eval cases' PRs; and
    `fake-gh.js` with `build-shop.js`, the `gh` and the repo the
    `pr-loop-*` cases and `pr-loop.test.js` run against
- `.claude/skills/verify/` — how to prove a change to this repo works, by
  what it touches. Run it before opening or updating a PR here.
- `scripts/check-repo.js` — checks `.claude-plugin/` manifests (JSON, version
  sync, `"source": "./"`), component frontmatter, eval frontmatter +
  `evals/README.md` parity, `README.md` roster/tree parity, and verbatim
  Severity Scale parity across `skills/pr-description/SKILL.md`,
  `agents/code-reviewer.md` and `ci/reviewer.md`. Also update `docs/agentic-loop.html` when
  changing workflow, risk rubric, fix-loop bounds, or hard stops.
- `.github/workflows/ci.yml` — three jobs, matched by name in `main`'s
  ruleset, so never rename one: `check` (`check-repo.js` and all unit
  tests), `pr-body`, and `review`, which runs the PR's own copy of `ci/` and
  follows `REVIEW.md` from the base branch. `review` needs `check` and
  runs even when it fails. On a fork's PR or a draft it fails rather than
  skips, since GitHub counts a skipped required check as passed. After an
  `/accept`, `/two-way` or `/verified` comment, re-run the job: it grades
  the last round again without calling the model. Triggers stay on
  `pull_request`: `pull_request_target`, `issue_comment` and `workflow_run`
  would give a fork's PR the secrets.

When renaming or changing a component, grep its name across `skills/`,
`agents/`, `README.md`, `docs/` and `evals/`: `check-repo.js` doesn't check prose.

## Commits

- **Atomic:** one commit is one logical change. Split unrelated edits into
  separate commits, and stage files by name, never with `git add -A`.
- **Conventional Commits:** `type(scope): subject`, with the subject in the
  imperative and 72 characters at most. Types are `feat`, `fix`, `docs`,
  `refactor`, `test`, `chore`, `ci`, `perf` and `build`. A breaking change gets
  `!` after the type and a `BREAKING CHANGE:` footer. Reference issues as
  `Refs #N` or `Closes #N`.
- **No working-state trace:** never put `.claude/dev/` paths or dev-tasks IDs
  in a commit message. GitHub `#N` references are fine.

## Deliberate Design Decisions (Do Not Undo)

- **Minimal harness, deterministic boundaries.** Avoid multi-hundred-line
  generic checklists and multi-agent specialist org charts (which raise cost
  and hurt frontier models). Keep prompts lean; enforce hard invariants in
  Node.js scripts (`review-report.js`,
  `review-round.js`, `pr-body.js`, `pr-loop.js`, `dev-tasks.js`,
  `check-repo.js`).
- **The model supplies data, scripts decide.** CI's reviewer writes a JSON
  report and scripts check it, grade the round, compute the risk and write
  the comments; `pr-loop.js` reads the round's hidden state, never its
  prose. Parsing model-written markdown with regexes rejected correct
  reviews over formatting, and fixing one parsing rule kept opening another
  (#43). Keep the rules in `review-report.js`, in one copy. The authoring
  session never writes or edits a report: in the #43 evals, sessions given a
  rejected report patched it by script.
- **No generic test/verify agents.** Consuming repos define their own
  `.claude/` qa/verify skills or documented test commands; missing ones record
  `NOT RUN` and raise PR risk.
- **Gates run once at the PR boundary, in CI, not per commit.**
  `commit-push-pr` runs the repo's own check and verify skill, opens the PR,
  and waits: the required `check` and `review` jobs are the gate, the same
  for every agent. A base branch that doesn't require `review` is a hard
  stop, since a missing gate must never read as green. The built-in
  `/code-review` and `/security-review` are ad hoc and local; never auto-run
  `/code-review ultra` (user-triggered and billed). One local `/simplify`
  pass (or the same pass by hand, for an agent without it) runs before the
  check: it edits code, so the review has to see its result.
- **Fresh-context independence & bounded fix loop.** Never review or grade your
  own branch inline: the authoring session has a stake in how much work the
  findings create. CI's reviewer grades cold, and scripts hold each finding's
  first grade: a later round may raise it, never lower it or re-tag it
  existing; a disagreement reaches the human as `disputed`. The loop makes at
  most 2 fix rounds, counted by `pr-loop.js` from the commits CI reviewed.
  Unbounded rounds did not converge: every fix raised new minor findings.
  Don't raise the round count. A round needs an open introduced CRITICAL or
  HIGH, a contained MEDIUM, or a failing check; LOWs alone don't earn a push.
  Hard stops: the base doesn't require the review, the base fails its own
  check, the review fails twice, or after 2 rounds something still blocks.
  Attended asks; unattended leaves a `[BLOCKED]` draft PR. A hard stop never
  proceeds on its own. Existing problems never block a PR, since that would
  block every ship until they were patched.
- **Withheld security findings are found again locally.** On a public repo CI
  says only that there is one, so the loop runs `/security-review` in a
  subagent to find it, and stops for the user if it can't. The details go in
  the gitignored `context.md` and nowhere else.
- **Unattended is defined; doubt means attended.** Only a headless run, or one
  told up front not to stop and ask, is unattended; it never proceeds for the
  user, lowers a severity, or makes a one-way-door change.
- **The PR tells the human what to look at,** so the human only merges. CI's
  round comment lists the risk, the unresolved findings and what needs a
  person; the PR body's `Needs human review` holds only what the author
  knows. The body carries no risk level and no findings: it is written before
  the review and append-only after round 1, so they would go stale. Don't cut
  either list as noise.
- **Never weaken tests to pass a gate.** Never delete, skip, or loosen a test.
- **Dev-tasks separation.** `.claude/dev/` is gitignored working state,
  invisible to other contributors — zero trace in commits or PRs. `plan.md` is
  fixed once accepted; later decisions and `## Plan Changes` go in append-only
  `context.md`. CI's reviewer can't see any of it: the PR body and the linked
  issue as they were on round 1 are the scope, plus dated `## Scope changes`
  entries, so copy the decisions a PR rests on into its body. A code owner's
  `/accept`, `/two-way` and `/verified` comments are copied back into
  `context.md` by `pr-loop.js capture`.
- **Consent-gated harness edits & `AGENTS.md` source of truth.** `sharpen` and
  `agent-sync` never edit harness files without explicit user consent in that
  conversation. `AGENTS.md` + `.agents/rules/` is the source of
  truth because nearly every harness reads `AGENTS.md` and Antigravity reads
  `.agents/rules/`; rule files need `trigger:` headers (Antigravity drops a
  rule without one) and `.claude/rules -> ../.agents/rules` (Claude Code reads
  no `.agents/` path). Repos with no `AGENTS.md` use `CLAUDE.md` +
  `.claude/rules/`. Always edit real paths, never through symlinks: Claude
  Code's Edit tool refuses links, and a tool that saves by replacing the file
  turns a link into a copy that drifts.
- **Style is the linter's job.** Style-only preferences without a project rule
  or linter config are not findings.

## Pull Requests

Every PR body follows `.github/pull_request_template.md`, whichever agent
writes it: Summary (before and after), Decisions, Changes, Testing, Output,
Evidence, Checks, and Needs human review. Fill each section from what actually
ran, and pass the body to `gh pr create --body-file`. The `pr-body` job fails
on a section that is missing or left as the template has it, and the review
doesn't start until it passes. Once CI's review has posted its first round,
never replace an open PR's body: the job fails on any edit but dated entries
under `## Scope changes` and `ci/scripts/pr-data.js`'s hidden data. Security
details depend on the repo's visibility: withheld on a public repo; on a
private one, given in full except for existing findings, which are withheld
everywhere.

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
- Set `TMPDIR` outside `/tmp` on Linux/WSL: Claude Code 2.1.304 through at
  least 2.1.322 mounts `/tmp` scratch dirs read-only, so every case fails at
  `git init` (anthropics/claude-code#106687).
- Use `--judge-model claude-opus-5-5`: replaying three correct replies a
  Sonnet judge had failed, it failed one every time and flipped on another,
  while an Opus judge passed all three every time (the default Haiku judge
  fails such runs too).
- Prefer deterministic `regex`/`tool_used`/`file_exists` graders, and give an
  LLM grader one check: a judge failed a multi-item rubric 3–0 on a reply that
  passed every item alone.
- Read `evals/README.md` before running or writing cases, and keep it in sync.
  Change a skill's contract and its eval case in the same commit.

## Releasing a New Version

1. Bump `version` in **both** `.claude-plugin/plugin.json` and
   `.claude-plugin/marketplace.json` as the final commit (major bump for
   removed/renamed components). Keep `"source": "./"` in `marketplace.json`.
2. Run `node scripts/check-repo.js && node --test 'skills/*/scripts/*.test.js' 'scripts/*.test.js' 'ci/scripts/*.test.js'`.
3. Open the bump as its own PR to `main`; the maintainer merges it once CI
   passes. `main` takes no direct pushes.
4. After the merge, refresh marketplace first, then update plugin and restart Claude Code:
   ```bash
   claude plugin marketplace update rahul-claude-code-toolkit
   claude plugin update claude-code-toolkit@rahul-claude-code-toolkit
   ```
