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

- `agents/agent-sync.md` — the only agent: a cross-harness instruction file
  auditor with rule-pruning checks.
- `skills/<name>/SKILL.md` (5) — `commit-push-pr` (+ `release-mode.md`),
  `dev-tasks`, `sharpen`, `review-plan`, and `create-gh-issues`. Phrase argument handling in prose
  ("if the user provided X") rather than with `$ARGUMENTS` placeholders: those
  are Claude Code-only, and the same skills run in Antigravity and pi.
- `skills/<name>/scripts/*.js` — zero-dependency CommonJS validators +
  `node:test` suites (`*.test.js`):
  - `skills/commit-push-pr/scripts/pr-loop.js` (the PR loop's steps; its header
    says what it may call, trust and write)
  - `skills/dev-tasks/scripts/dev-tasks.js`
  Skills invoke scripts relative to `<skill-dir>/scripts/<name>.js` so they
  work across plugin caches and harnesses (Claude Code, Antigravity, pi).
- `ci/` — the shared CI review, run on every PR here and in the repos that
  use this toolkit. Read `ci/AGENTS.md` before changing `ci/`, `templates/`,
  `skills/commit-push-pr/`, `.github/workflows/` or `.github/dependabot.yml`, or
  handling a Dependabot PR: it has the design decisions that govern them.
- `.claude/skills/verify/` — how to prove a change to this repo works, by
  what it touches. Run it before opening or updating a PR here.
- `scripts/check-repo.js` — checks the manifests, component and eval
  frontmatter, and that `README.md` lists every agent and skill (nothing else in
  its tree) and `evals/README.md` every eval case. Update `docs/agentic-loop.html`
  by hand when changing workflow, risk rubric, fix-loop bounds, or hard stops.
- `.github/workflows/ci.yml` — the required `check`, `pr-body` and `review`
  jobs: never rename one, or move the triggers off `pull_request`.

When renaming or changing a component, grep its name across `skills/`,
`agents/`, `README.md`, `docs/` and `evals/`: `check-repo.js` doesn't check prose.

## Cloud Sessions

All of this repo's work can be done in a Claude Code cloud session
(`CLAUDE_CODE_REMOTE=true`). The deny rules and the `Stop` hook load there too.
What differs:

- **The plugin isn't loaded.** When a task calls for `commit-push-pr`,
  `dev-tasks`, `review-plan`, `sharpen` or `create-gh-issues`, read
  `skills/<name>/SKILL.md` and follow it; `<skill-dir>` is `skills/<name>`.
- **`gh pr`, `gh issue` and `gh repo` are refused.** `commit-push-pr` names the
  `gh api` calls to use instead.
- **Never merge a PR or turn on auto-merge, by any route.** The session acts on
  GitHub as the maintainer, admin rights included, so nothing on GitHub stops it,
  and the deny rules catch only the commands they name. If a merge looks needed,
  say so and stop.
- **The machine doesn't last, and `.claude/dev/` goes with it.** Every decision
  the work rests on has to be in the PR body before you finish.
- **Untracked files:** the cloud has a `Stop` hook of its own that asks you to
  commit and push them. Never commit a stray file to satisfy it: delete it, or
  move it out of the repo.
- **No secrets.** Nothing here needs one: the evals run on the session's own
  login. Never ask for a key, and never print the environment.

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
  and hurt frontier models). Keep prompts lean; enforce hard rules in scripts.
- **The model supplies data, scripts decide.** CI's reviewer writes a JSON
  report; scripts check it, grade the round, compute the risk and write the
  comments. Never parse model-written markdown, and never write or edit a
  report from the authoring session. The full decision is in `ci/AGENTS.md`.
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
  findings create, and scripts hold each finding's first grade. The loop makes at
  most 2 fix rounds, counted by `pr-loop.js` from the commits CI reviewed.
  Unbounded rounds did not converge: every fix raised new minor findings.
  Don't raise the round count. A round needs an open introduced CRITICAL or
  HIGH, a contained MEDIUM, or a failing check; LOWs alone don't earn a push.
  Hard stops: the base doesn't require the review, the base fails its own
  check, the review fails twice, or after 2 rounds something still blocks.
  Attended asks; unattended leaves a `[BLOCKED]` draft PR, or no PR at all when
  the base fails its check or a release's integration branch isn't green. A hard
  stop never proceeds on its own. Existing problems never block a PR, since that
  would block every ship until they were patched.
- **Withheld security findings go to a private report, else are found again
  locally.** On a public repo the PR says only that there is one. The details
  go in the private report and the gitignored `context.md`, and nowhere else.
  It is closed only on a person's yes. The full decision is in `ci/AGENTS.md`.
- **Unattended is defined; doubt means attended.** Only a headless run, or one
  told up front not to stop and ask, is unattended; it never proceeds for the
  user, lowers a severity, or makes a one-way-door change. Told to use its best
  judgment, it settles what is easy to undo, and lists each decision in the PR.
- **Dependabot's PRs pass by script, and a person merges them.** Never
  auto-merge one. The full decision is in `ci/AGENTS.md`.
- **No stacked PRs.** `dev-tasks` works an accepted plan's tasks and opens one
  PR per phase without asking. CI and the ruleset cover only PRs into the base,
  so a phase that needs an open PR's code stays local and unpushed until that
  PR merges, one phase ahead at most. The base has to pass the repo's check
  before any work starts on it.
- **The PR tells the human what to look at,** so the human only merges. CI's
  round comment lists the risk, the unresolved findings and what needs a
  person; the PR body's `Needs human review` holds only what the author knows.
  The body carries no risk level and no findings, which would go stale: it is
  append-only after round 1. Don't cut either list as noise.
- **Never weaken tests to pass a gate.** Never delete, skip, or loosen a test.
- **Dev-tasks separation.** `.claude/dev/` is gitignored working state,
  invisible to other contributors — zero trace in commits or PRs. `plan.md` is
  fixed once accepted; later decisions and `## Plan Changes` go in append-only
  `context.md`. CI's reviewer can't see any of it: the PR body and the linked
  issue as they were on round 1 are the scope, plus dated `## Scope changes`
  entries, so copy the decisions a PR rests on into its body.
- **Consent-gated harness edits & `AGENTS.md` source of truth.** `sharpen` and
  `agent-sync` never edit harness files without explicit user consent in that
  conversation. `AGENTS.md` + `.agents/rules/` is the source of truth because
  nearly every harness reads `AGENTS.md` and Antigravity reads `.agents/rules/`;
  the README's "AGENTS.md project" section has the `trigger:` header and
  `.claude/rules` link that setup needs. Repos with no `AGENTS.md` use
  `CLAUDE.md` + `.claude/rules/`. Always edit real paths, never through symlinks.
- **Style is the linter's job.** Style-only preferences without a project rule
  or linter config are not findings.

## Pull Requests

Every PR body follows `.github/pull_request_template.md`, whichever agent
writes it. Fill each section from what actually ran, and pass the body to
`gh pr create --body-file`. The `pr-body` job fails on a section that is
missing or left as the template has it, and the review doesn't start until it
passes. Once CI's review has posted its first round, never replace an open PR's
body: the job fails on any edit but dated entries under `## Scope changes` and
`ci/scripts/pr-data.js`'s hidden data. Security details are withheld on a public
repo; on a private one, give them in full except for existing findings, which
are withheld everywhere.

## Working Tree vs Installed Plugin

The installed plugin serves from `~/.claude/plugins/` (pulled from GitHub).
Local edits don't reach live sessions until committed, pushed, and updated.

## Behavioral Evals (`evals/`)

Run against the working tree, no push needed (Claude Code 2.1.269+):

```bash
TMPDIR=$HOME/.cache/eval-tmp claude plugin eval . --case <case> --runs 1 --ablation none --no-publish --judge-model claude-opus-5-5 --allow-tools Bash Write Edit
```

- Add `--scaffold` for a case whose `case.yaml` has a `scaffold_script`. Keep the
  other flags, and `TMPDIR` outside `/tmp`: `evals/README.md` says why.
- Prefer deterministic graders, and give an LLM grader one check.
- Read `evals/README.md` before running or writing cases, and keep it in sync.
  Change a skill's contract and its eval case in the same commit.

## Releasing a New Version

Follow the README's "Updating" steps. Bump `version` in **both**
`.claude-plugin/` manifests (major bump for removed or renamed components) in its
own PR to `main`. The maintainer merges it once CI passes, never you.
