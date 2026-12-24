# claude-code-toolkit

Universal Claude Code plugin with agents and skills for development
workflow automation. Works across any language, framework, or
project type — Go, Python, Rust, TypeScript, Java, Ruby, C#, PHP, and more.

---

## What's Inside

### Agents (2) — auto-dispatched by Claude based on your request

| Agent | What It Does |
|-------|--------------|
| `code-reviewer` | Single-pass fresh-context independent review of a branch diff — bugs, removed behavior, caller impact, security (including installed scanners and planted agent instructions), performance regressions, docs/harness factual drift, and test coverage — grading severities on the Severity Scale, tagging `introduced`/`existing`, verifying optional built-in `/code-review` & `/security-review` reports, and deciding must-fix / contained / not-contained |
| `agent-sync` | Audits every agent harness's instruction files (`AGENTS.md`, `.agents/rules/`, `CLAUDE.md`, `.claude/` rules, Gemini, Cursor, Copilot) for factual drift, contradictions, cross-harness setup issues (shadowed `AGENTS.md`, unlinked `.claude/rules`, rules missing `trigger:`), enforcement claims (branch protection, required CI jobs, CODEOWNERS) checked with read-only `gh api`, prose never/always rules a deny rule, hook, test, or CI check could enforce, and bloated/stale rules to prune (pointing to `/doctor prompt-audit`) |

> Test running and app verification are intentionally **not** shipped as
> generic agents — define a qa/verify skill in each repo's `.claude/`
> directory instead. See [Migrating from v2](#migrating-from-v2).

### Skills (5) — auto-loaded by Claude when context matches

| Skill | What It Does |
|-------|--------------|
| `pr-description` | Generates structured PR descriptions: current behavior in Summary, new behavior in Changes, screenshots or runtime output, 5-dimension risk assessment (LOW/MEDIUM/HIGH/CRITICAL), Needs human review, and Unresolved findings — the model writes the prose and gate results as JSON, and `render-pr-body.js` renders the body (risk computed by `verify-risk-level.js`, prose checked by `check-pr-body.js`) |
| `commit-push-pr` | Two-mode inner loop: fast atomic commits (no gates), then gated PR creation once at the PR boundary — repo tests/verify + built-in `/code-review` & `/security-review` + fresh-context `code-reviewer`, bounded 2-round fix loop + 1 LOW cleanup pass + closing review, hard stops (`[BLOCKED]` draft when unattended), unattended `Friction:` reporting, and concise release mode (`release-mode.md`) |
| `dev-tasks` | Maintains gitignored task files (`plan.md`, `context.md`, `tasks.md`) under `.claude/dev/` with immutable accepted plans, same-turn product decision records, status tracking through release, and `dev-tasks.js` closeout helpers |
| `sharpen` | Bidirectionally sharpens the repo harness — proactively encodes recurring mistakes into minimal guards (a deny rule for what can't be taken back; a hook, CI check, test, or lint rule for what must hold every time; prose for judgment calls) OR prunes stale/bloated rules (`/doctor prompt-audit`); on request, a retro over the last 50 merged PRs proposes a guard per problem found in 2+ PRs (local session, needs `gh`) — always consent-gated |
| `review-plan` | Fresh-context staff engineer critique of a plan before execution, with a LOW/MEDIUM/HIGH/CRITICAL risk level on the `pr-description` scale |

### Bundled (already in Claude Code — use alongside this plugin)

| Command | When to Use |
|---------|-------------|
| `/simplify` | Optional polish pass for code reuse, quality, and efficiency |
| `/batch` | Large-scale refactors across many files — parallelizes into 5–30 units |
| `/btw` | Provide additional input while Claude is working |
| `/code-review` | Correctness review of the diff or branch with caller tracing and removed-behavior audit — ship mode runs it alongside `code-reviewer`; never auto-runs `/code-review ultra` (billed) |
| `/security-review` | Diff-scoped security review with strict false-positive filtering — ship mode runs it alongside `code-reviewer` (which adds installed security scanners and existing-code coverage) |
| `/doctor prompt-audit` | Audit instruction files and prompts for bloated or hobbling rules (referenced by `sharpen` and `agent-sync`) |
| `/run` | Launch and drive the project's app to confirm a change works — build repo-local verify skills on top of it |
| `/init` | Generate a `CLAUDE.md` for a repo (in an `AGENTS.md` repo, merge into `AGENTS.md` so `CLAUDE.md` doesn't hide it) |
| Auto-memory / `/remember` | Personal, user-level lessons and preferences (vs `sharpen` repo-shared rules and `dev-tasks` task state) |

> Availability varies by Claude Code version. Ship mode runs the built-in
> `/code-review` and `/security-review` skills alongside the single fresh-context
> `code-reviewer` agent (which runs installed security/lint scanners, audits
> bugs/perf/docs/harness drift, verifies `/code-review` candidates, merges
> duplicates, and grades severities + `introduced`/`existing` tags in one pass).
> It writes its findings to a JSON report file (`code-review/v1`), which
> `review-report.js` checks and renders, so a correct review is never sent
> back over formatting.
> A missing built-in skill is recorded `N/A` (missing-tool gap, keeping risk
> above LOW). On a pure docs-only diff (`ship-context.js diff-info` →
> `gate_scope: docs-only`), `code-reviewer` and repo Tests (when defined) still
> run while inapplicable gates (`Runtime verification`, `Code review (built-in)`,
> `Security (built-in)`, and `Tests` when no test command exists) record
> `N/A — docs-only diff`, which is not a gap and allows LOW risk.

---

## Language & Framework Support

The toolkit is language-agnostic: `code-reviewer` reviews any stack and runs
whichever security, dependency, and lint scanners are installed, and ship
mode's Tests gate runs the repo's own test command. No configuration needed.

| Category | Supported |
|----------|-----------|
| **Languages** | Go, TypeScript/JavaScript, Python, Rust, Java, Kotlin, Ruby, C#, PHP, Elixir, Swift, C/C++ |
| **Frontend** | React, Next.js, Vue, Nuxt, Svelte, Angular, React Native, Expo |
| **Backend** | Express, Fastify, Django, Flask, FastAPI, Rails, Spring Boot, Laravel, Phoenix, ASP.NET, Gin, Actix |
| **Testing** | go test, jest, vitest, pytest, cargo test, JUnit, Gradle, RSpec, PHPUnit, dotnet test, mix test, swift test |
| **Databases** | PostgreSQL, MySQL, SQLite, MongoDB — via any ORM or query builder |
| **Build tools** | npm, Cargo, Gradle, Maven, Make, CMake, Mix, pip, Bundler, Composer |

Monorepos with multiple sub-projects are supported via nested `AGENTS.md` (or `CLAUDE.md`) test commands covering each changed sub-project.

---

## Installation

### Option 1: Plugin Install (recommended)

In Claude Code:

```
/plugin install claude-code-toolkit@rahul-claude-code-toolkit
```

Choose **"Install for you (user scope)"** for global availability across all projects.

> **First time?** Register the marketplace first:
> ```
> /plugin marketplace add https://github.com/rsurasin/claude-code-toolkit
> ```

### Option 2: Local (for development/testing)

```bash
claude --plugin-dir /path/to/claude-code-toolkit
```

### NixOS Notes

Claude Code stores plugins in `~/.claude/plugins/cache/` (mutable home
directory state). This works fine on NixOS — just ensure `~/.claude/` isn't
managed as immutable by home-manager. Run `/plugin install` once after
`claude` is available in your shell.

---

## Setting Up a Project

The toolkit reads a project's instructions and rules from one place,
and expects one of two setups. It doesn't repair other setups;
`agent-sync` reports them so you can fix them.

### AGENTS.md project (recommended)

`AGENTS.md` and `.agents/` are the source of truth. Most agent tools
read them, so Claude Code, Codex, Antigravity and Gemini all see the
same instructions.

```
AGENTS.md                 # main instructions, including the test command
src/api/AGENTS.md         # optional: one part of the code (Claude Code, Codex; not Antigravity)
.agents/rules/*.md        # rule files
.claude/rules -> ../.agents/rules   # link, so Claude Code reads the rules
```

- **No `CLAUDE.md`, or one that points to `AGENTS.md`.** Claude Code
  2.1.277 and later reads `AGENTS.md`, but only while there is no
  `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` in the repo and
  no `CLAUDE.md` in a folder above it. If you need a `CLAUDE.md`, use
  one of these:
  - a link, for older Claude Code or a tool that reads only
    `CLAUDE.md`: `ln -s AGENTS.md CLAUDE.md`;
  - an import, for instructions only Claude Code can use, such as its
    built-in skills:

    ```markdown
    @AGENTS.md

    ## Claude Code only
    - Before opening a PR, run `/code-review` and `/security-review`.
    ```

  Keep everything every agent needs, including the test command, in
  `AGENTS.md`: the toolkit reads the test command from `AGENTS.md` and
  `.agents/rules/`, and other agents never see `CLAUDE.md`.
- **Claude Code's "Project instructions" setting** (`/config`) decides
  which of these files it loads. The toolkit and `agent-sync` assume the
  default, `claude-md-or-agents-md`, where any `CLAUDE.md` hides
  `AGENTS.md`. Two other values change that:
  - `claude-md-and-agents-md` loads both, so a separate `CLAUDE.md`
    stops hiding `AGENTS.md`. The setting is per machine (user or
    managed settings; a repo's `.claude/settings.json` can't set it), so
    teammates without it still need the setup above, and `agent-sync`
    still reports the `CLAUDE.md`.
  - `claude-md` never loads `AGENTS.md`, even with no `CLAUDE.md`, so
    Claude Code gets none of an AGENTS.md project's instructions. Don't
    use it with this setup.
- **Give every rule file a `trigger:` header.** Antigravity silently
  drops a rule without one. Claude Code scopes a rule to files only by
  `paths:`, so a rule for one part of the code carries both:

  ```markdown
  ---
  trigger: glob
  globs: src/api/**
  paths:
    - "src/api/**"
  ---
  ```

  A rule for the whole repo needs only `trigger: always_on`.
- **Link `.claude/rules` back:**
  `mkdir -p .claude && ln -s ../.agents/rules .claude/rules`,
  then commit the link. Claude Code never reads `.agents/` directly.
- **Gemini CLI** reads `AGENTS.md` only when `.gemini/settings.json`
  lists it: `{"context": {"fileName": ["AGENTS.md"]}}`.
- **Edit the real files**, `AGENTS.md` and `.agents/rules/`, not the
  links. Some editors save by replacing a link with a copy, which then
  drifts.
- **On Windows**, links need `git config core.symlinks true` (and
  Developer Mode). Without it, git checks a link out as a small text
  file.

### Claude project

A repo with no `AGENTS.md` is a Claude project. Its instructions are in
`CLAUDE.md` or `.claude/CLAUDE.md` and its rules in `.claude/rules/`.
This works with every toolkit component, but other agent tools won't
read the files.

### Both setups

- **Write the test command in the instruction file.** Ship mode's
  Tests gate runs your repo's qa skill if it has one. Otherwise it runs
  the command your instruction file names, and only falls back to the
  package scripts when the file names none. A nested `AGENTS.md` (a
  nested `CLAUDE.md` in a Claude project) can name its own folder's
  command: the gate runs it as well as the root one whenever the branch
  changes a file in that folder or below it.
- **Add qa and verify skills** in `.claude/skills/` for the Tests and
  Runtime verification gates. See [Migrating from v2](#migrating-from-v2)
  for an example.
- **Check the setup** by asking Claude to "check the agent instruction
  files". `agent-sync` reports any file that hides `AGENTS.md`, a
  missing or unlinked `.claude/rules`, a rule without `trigger:`, a
  broken link, and facts that no longer match the code.

To move an existing Claude project over, see
[Upgrading to v4](#upgrading-to-v4).

---

## MCP Server Configuration (optional, for mobile verification)

If your repo-local verification skill covers a **mobile app** (React
Native / Expo), pairing it with MCP servers enables native device
automation:

### Android (works on Linux/NixOS)

```json
{
  "mcpServers": {
    "mobile-mcp": {
      "command": "npx",
      "args": ["-y", "@mobilenext/mobile-mcp@latest"]
    }
  }
}
```

Requires: ADB installed and in PATH, Android emulator running or device connected.

### iOS (macOS only)

```json
{
  "mcpServers": {
    "expo-mcp": {
      "type": "url",
      "url": "https://mcp.expo.dev/sse"
    },
    "xc-mcp": {
      "command": "npx",
      "args": ["xc-mcp"]
    }
  }
}
```

Requires: Xcode installed, iOS simulator.
Also install: `npx expo install expo-mcp --dev` in your project.
Start dev server with: `EXPO_UNSTABLE_MCP_SERVER=1 npx expo start`

### Expo MCP (cross-platform)

```json
{
  "mcpServers": {
    "expo": {
      "type": "url",
      "url": "https://mcp.expo.dev/sse"
    }
  }
}
```

Provides documentation search, dependency management, and (with local
capabilities) testID-based element interaction.

---

## Recommended Hooks (per-repo, not included in plugin)

Hooks should live in each project's `.claude/settings.json` (with their
scripts under `.claude/hooks/`), not in a universal plugin. They should be precise, project-specific, and fail loud.

**PostToolUse** — format each file immediately after Claude writes it.
Use your project's actual formatter (prettier, gofmt, black, rustfmt, etc.).

**Stop** — run a fast compile/lint check when Claude finishes a task.
Scope to changed files only to keep it under a few seconds.

See the [Claude Code hooks documentation](https://code.claude.com/docs/en/hooks)
for configuration details.

---

## Usage

### Natural language — Claude routes automatically

```
"review my changes"              → code-reviewer agent (add /code-review and /security-review for built-in passes)
"update the agent instructions"  → agent-sync agent
```

For "run the tests" or "verify the app works", define qa/verify skills in
each repo's `.claude/` directory — see [Migrating from v2](#migrating-from-v2).

### Skills activate automatically

```
"generate a PR description"      → pr-description skill (with risk assessment)
"commit this"                    → commit-push-pr skill (commit mode: fast atomic commit + push)
"ship this / open a PR"          → commit-push-pr skill (ship mode: gates over full branch diff, then PR)
"promote dev to main"            → commit-push-pr skill (release mode: feature list + release steps in the release PR)
"the release PR merged"          → commit-push-pr skill (release mode: confirm issues closed, close out task folders)
"let's plan the logging feature" → dev-tasks skill (creates .claude/dev/features/<date>-<slug>/)
"let's plan GitHub issue #31"    → dev-tasks skill (creates .claude/dev/features/<date>-gh-31-<slug>/)
"catch me up"                    → dev-tasks skill (reads existing task files)
"no, do it this way" (a correction) → sharpen skill (proposes a harness rule; asks consent first)
"run a sharpen retro"            → sharpen skill, retro mode (last 50 merged PRs; local session with gh)
```

### Slash commands

```
/sharpen                         → encode a mistake into a harness improvement (skill; also fires proactively)
/commit-push-pr                  → commit mode by default; ship mode (gates + PR) when asked to ship; release mode for an integration → default branch PR
/review-plan                     → critical plan review with risk level (skill; also fires proactively)
```

---

## Recommended Workflow

For a visual overview of this loop, from plan to merge, open
[`docs/agentic-loop.html`](docs/agentic-loop.html) in a browser (GitHub
shows its source, not the page).

### Daily Development
1. Start session: `dev-tasks` (if picking up where you left off); it also
   lists task folders still `merged to <base> (<sha>), not released`
2. Plan: work the plan out with Claude, with or without Plan Mode, and
   `dev-tasks` writes it to the task's `plan.md`. For a complicated feature
   or bug fix, the `review-plan` skill critiques that plan in a
   fresh-context subagent before you accept it (LOW/MEDIUM/HIGH/CRITICAL —
   CRITICAL means reconsider the approach)
3. Implement: Let Claude work in auto mode. Whenever you settle a
   product question along the way, `dev-tasks` records the decision in
   the task's `context.md` in the same turn: options, pros and cons, why
   it won, trade-offs, and when to revisit it
4. Polish (optional): `/simplify` after completing a feature if desired
5. Commit per task: `/commit-push-pr` — commit mode makes a fast, atomic
   commit (one task = one commit) and pushes; no gates, no PR
6. Ship: when the feature is complete, "open a PR" — ship mode runs the
   5 quality gates once over `<base>...HEAD` (repo Tests, Runtime verification,
   built-in `/code-review` & `/security-review`, and the fresh-context
   `code-reviewer` agent; on pure docs-only diffs, `code-reviewer` and repo
   Tests still run while inapplicable gates record `N/A — docs-only diff`
   without raising risk). `code-reviewer` grades findings cold, merges built-in
   reports, and separates introduced vs existing findings, returning them as
   JSON that a script checks (a re-review may raise a finding's first grade,
   never lower it) and later renders into the PR body; introduced findings
   are fixed in at most 2 fix rounds + 1 LOW cleanup pass + 1 closing review.
   Hard stops (test already failing on base, `code-reviewer` failing twice, or
   after 2 rounds a branch-broken test or introduced CRITICAL/HIGH still open)
   stop and ask in attended runs or open a `[BLOCKED]` draft PR when
   unattended. The ship report opens with a one-line `Status:` and surfaces
   tooling/environment blockers under `Friction:`.
7. Learn: `sharpen` fires proactively on mistakes or hobbling rules — proposing
   minimal guards or rule pruning, applied only with your consent

### Periodic Maintenance
1. `agent-sync` agent: "audit the agent instruction files" (checks factual
   drift, enforcement claims against the repo settings, contradictions,
   cross-harness setup, bloated/stale rules, and rules that could be enforced)
2. `/doctor prompt-audit`: prune bloated or hobbling prompt instructions
3. `sharpen` retro, every few weeks: "run a sharpen retro" reads the last 50
   merged PRs with `gh` (a local session: `gh pr` doesn't work in the cloud),
   groups problems found in 2 or more, and proposes one guard per group

### Releasing an Integration Branch
For repos that merge features into an integration branch (e.g. `dev`) and
promote it to the default branch later:

1. "Promote dev to main": `commit-push-pr` release mode lists the PRs
   merged since the last release, maps each to its task folder (by the
   `gh-<N>` in the branch or folder name, or the issue it closes), runs
   the gates over the release diff, and opens the release PR with the
   feature list, each feature's release steps (deploy pairings,
   migrations, flags), and a `Closes #N` per issue. It carries no `.claude/dev/` paths or task IDs.
2. "The release PR merged": release mode confirms every `Closes #N` issue
   closed, does the release steps you approve or hands them off, and marks
   each task folder `released (<release PR #N>, <date>)`.

In repos without an integration branch, a feature PR merged straight into
the default branch is its own release: the same post-merge closeout runs
for it.

---

## Directory Structure

```
claude-code-toolkit/
├── .claude/
│   ├── settings.json                # This repo's Stop hook and deny rules for agent sessions
│   ├── hooks/
│   │   └── on-stop.js               # Stop hook: runs the verify command, sends Claude back on failure (3 tries)
│   └── skills/
│       └── verify/SKILL.md          # How to prove a change to this repo works, by what it touches
├── .claude-plugin/
│   ├── plugin.json                  # Plugin manifest
│   └── marketplace.json             # Distribution catalog
├── .github/
│   ├── pull_request_template.md     # The PR format every agent fills in
│   ├── CODEOWNERS                   # The maintainer owns every path
│   └── workflows/
│       └── ci.yml                   # CI: check (consistency + unit tests), pr-body and review jobs
├── agents/
│   ├── code-reviewer.md             # Single-pass fresh-context PR/branch review & grading
│   └── agent-sync.md                # Cross-harness instruction file auditor & rule-pruning checker
├── skills/
│   ├── pr-description/
│   │   ├── SKILL.md                 # PR description generator w/ 5-row risk assessment
│   │   └── scripts/
│   │       ├── review-report.js     # code-reviewer JSON report (code-review/v1): check, derive, render
│   │       ├── render-pr-body.js    # Renders the PR body from the input JSON and the reports
│   │       ├── verify-risk-level.js # Deterministic Risk Level & qualifier calculator/verifier
│   │       ├── check-pr-body.js     # Prose checks: .env*/secret scan, task-file trace, private locations
│   │       ├── review-report.test.js # Unit tests for review-report.js
│   │       ├── render-pr-body.test.js # Unit tests for render-pr-body.js
│   │       └── pr-description.test.js # Unit tests for the other pr-description scripts
│   ├── commit-push-pr/
│   │   ├── SKILL.md                 # Commit mode, ship mode, bounded fix loop, and rules
│   │   ├── release-mode.md          # Release PR + post-merge closeout (read in release mode)
│   │   └── scripts/
│   │       ├── ship-context.js      # gh pr create flags & diff inspector (gate scope, harness files, instruction files)
│   │       └── commit-push-pr.test.js # Unit tests for ship-context.js
│   ├── dev-tasks/
│   │   ├── SKILL.md                 # Task-specific cross-session context
│   │   └── scripts/
│   │       ├── dev-tasks.js         # Status scanner, folder-path builder, and release PR mapper
│   │       └── dev-tasks.test.js    # Unit tests for dev-tasks.js
│   ├── sharpen/
│   │   └── SKILL.md                 # Bidirectional mistake → harness & rule-pruning loop (consent-gated)
│   └── review-plan/
│       └── SKILL.md                 # Fresh-context plan critique with risk rubric
├── ci/
│   ├── action.yml                   # The shared CI review: one round, from the PR's data to the posted comments
│   ├── pr-body/action.yml           # PR body check: secrets, working notes, append-only scope
│   ├── reviewer.md                  # The review prompt (writes the code-review/v2 report)
│   ├── replay/
│   │   ├── pr-71.json               # A real PR's data as GitHub returned it, run by replay.test.js
│   │   └── build-pr.js              # Builds the PR a ci-reviewer-* eval case describes
│   └── scripts/                     # Each with a *.test.js beside it, or covered by ci-review.test.js
│       ├── ci-review.js             # The review job's steps around the model: prepare, check, publish
│       ├── github.js                # The few GitHub API calls the jobs make
│       ├── overview.js              # The one comment that follows a PR across its rounds
│       ├── pr-body.js               # The pr-body job
│       ├── pr-data.js               # Records in the PR body what the verify skill ran
│       ├── publish.js               # Round comment + hidden state, scope log, threads, withheld security details
│       ├── review-round.js          # Grades a round: its input checked once, everything to post out
│       ├── risk.js                  # Risk rubric, one-way-door call, code owners' /accept, /two-way, /verified
│       ├── transcript.js            # Session record: what the review ran, from its transcript
│       └── untrusted.js             # Whose PR comment counts, and the cleaner for outside text
├── docs/
│   └── agentic-loop.html            # Visual overview of the workflow and ship mode's fix loop
├── evals/                           # Behavioral eval cases (claude plugin eval layout)
├── scripts/
│   ├── check-repo.js                # Repo consistency checker (manifests, frontmatter, evals, README, Severity Scale)
│   ├── check-repo.test.js           # Unit tests for check-repo.js
│   └── stop-hook.test.js            # Unit tests for .claude/hooks/on-stop.js
├── templates/
│   └── ci.yml                       # Starter workflow for a repo that uses the toolkit's CI review
├── .gitignore
├── AGENTS.md                        # Guidance for coding agents working on this repo (Claude Code 2.1.277+ reads it when no CLAUDE.md exists)
├── README.md
└── REVIEW.md                        # Review rules the CI review job reads from the base branch
```

The `dev-tasks` skill maintains its own working notes at runtime under a
gitignored `.claude/dev/` tree, organized by category and date:

```
.claude/dev/<category>/<YYYY-MM-DD>-[gh-<N>-]<slug>/   # e.g. refactors/2026-06-28-datetime-package/
├── plan.md      # accepted implementation plan, fixed once accepted
├── context.md   # append-only audit trail (decision records, plan changes, constraints, gotchas)
└── tasks.md     # work checklist with action log, release steps, and a final status line
```

Categories: `features/`, `refactors/`, `fixes/`, `chores/`, `research/`.

When the work comes from GitHub issue #N, the folder carries `gh-<N>-`
(e.g. `features/2026-10-04-gh-31-password-reset/`) and `commit-push-pr` names the
branch to match (`feat/gh-31-password-reset`). Without an issue, both drop the
segment.

---

## Design Philosophy

This plugin is built on three principles observed across staff-level engineers:

1. **Feedback loops over configuration.** `/sharpen` encodes every mistake
   into a permanent improvement. Each session makes the next one more capable.

2. **Verification over trust.** The `/commit-push-pr` gates confirm the
   project actually works — via each repo's own qa/verify skills, which
   know the project's real commands, alongside the fresh-context `code-reviewer`
   agent and built-in `/code-review` and `/security-review` — before a PR opens,
   and the PR carries a risk assessment showing exactly what was and wasn't
   verified. Verification 2-3x the quality of unverified work.

3. **Vanilla over complex.** The two agents (`code-reviewer` and `agent-sync`)
   handle independent review and instruction-file auditing. They don't try to
   control how Claude implements features — that's what `AGENTS.md` (or
   `CLAUDE.md` in a Claude project) and the task's `plan.md` are for.

---

## Upgrading to v4

- **Minimal harness (~84% prompt reduction, 8 agents → 2).** Removed
  `security-auditor`, `perf-audit`, `debugger`, `cross-repo-audit`, `doc-sync`,
  and `finding-triage`, along with `code-reviewer`'s nested 5-subagent fan-out,
  the mandatory `/simplify` pre-pass, and `validate-triage.js`. Ship mode now
  uses a 5-row Risk Assessment table (`Tests`, `Runtime verification`,
  `Code review`, `Code review (built-in)`, `Security (built-in)`): the single
  fresh-context `code-reviewer` audits bugs, security (including installed
  scanners and planted instructions), perf, and docs/harness factual drift,
  verifies `/code-review` & `/security-review` reports, and grades findings in
  one pass. Ship reports now include a `Friction:` line for unattended
  environment/tooling blockers, and `sharpen` + `agent-sync` support
  bidirectional rule pruning (pointing to `/doctor prompt-audit`).
- **`claude-sync` is now `agent-sync`.** It audits every agent
  harness's instruction files (`AGENTS.md`, `GEMINI.md`, Cursor and
  Copilot rules, as well as `CLAUDE.md` and `.claude/`) and reports
  where they contradict each other. Rename any `claude-sync` reference
  in your own prompts, hooks, or docs.
- **`AGENTS.md` and `.agents/rules/` are the source of truth.** The
  reviewers and other components that load project rules read
  `AGENTS.md` and `.agents/rules/` as well as `CLAUDE.md`,
  `.claude/CLAUDE.md` and `.claude/rules/`, and `sharpen` writes new
  rules to `AGENTS.md` and `.agents/rules/`. A repo with no `AGENTS.md`
  is treated as a Claude project and keeps using `CLAUDE.md` and
  `.claude/rules/`. To move a repo over:
  - `git mv CLAUDE.md AGENTS.md` (or `git mv .claude/CLAUDE.md AGENTS.md`);
  - `mkdir -p .agents && git mv .claude/rules .agents/rules` (if
    `.agents/rules/` already exists, move the files into it and remove
    the empty `.claude/rules` folder instead);
  - add a `trigger:` header to each rule (`always_on`, or `glob` with
    `globs:`) for Antigravity;
  - link the old folder back:
    `mkdir -p .claude && ln -s ../.agents/rules .claude/rules`,
    then `git add .claude/rules`.

  Claude Code ignores `AGENTS.md` while a `CLAUDE.md`,
  `.claude/CLAUDE.md` or `CLAUDE.local.md` exists, unless that file is
  a link to `AGENTS.md` or imports it (`@AGENTS.md` from the root,
  `@../AGENTS.md` from `.claude/CLAUDE.md`); `agent-sync`
  reports any other one. [Setting Up a Project](#setting-up-a-project) has the
  full setup.
- **Review reports and PR bodies are data.** In ship and release mode
  `code-reviewer` writes its findings as JSON (`code-review/v1`) instead
  of a markdown report, to a file in the task folder that ship mode names
  and never edits, and ship mode checks it with `review-report.js check`, which also derives the Verdict,
  the Fix loop and every must-fix call. `pr-description` takes an input JSON
  of prose and gate results, and `render-pr-body.js` renders the whole PR
  body from it and the reports. `ship-context.js review-check` is gone, and
  `check-pr-body.js` checks only the prose. Anything that read the
  reviewer's markdown report in ship mode, or called those two commands,
  needs the new ones.
- **More PRs get the `needs-human-review` label.** Ship mode's Needs
  human review line now names every harness file a PR changes
  (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, anything under `.agents/`,
  `.claude/`, `.gemini/` or `.cursor/`, `.cursorrules`, the Copilot,
  Windsurf and Cline rule files, and lint config), so any PR that touches one gets the
  label, even when every gate passes.
- **The fix loop can correct facts in instruction files.** `code-reviewer`
  reports instruction-file claims that no longer match the code as findings
  with `harness` set in its JSON report, and the fix loop may correct them: facts only (a command, a path, a
  version), never a rule, decision or workflow. Each such edit is marked
  `(fix loop)` on the Needs human review line.
- **`plan.md` no longer changes after planning.** `dev-tasks` records
  later decisions, and scope additions the user accepts, in
  `context.md` only, as decision records with no Key Decisions link;
  scope creep and unplanned work the task doesn't take on, and review
  findings marked not contained, go under a new `## Plan Changes`
  section there. `code-reviewer` reads the
  decision records made before ship mode's review started as scope.
- **Out-of-scope MEDIUM findings are no longer fixed automatically.**
  With two or more introduced MEDIUMs, a MEDIUM that asks for behavior the
  issue never captured is `not contained: scope`, listed in the PR for you to
  decide, and doesn't count toward the two. CRITICAL and HIGH findings are
  still fixed regardless.

## Upgrading to v3.1

v3.1.0 removed nothing and renamed nothing, so no setup changes were
required. It changed how ship mode reviews a branch and opens a PR. v4
keeps these behaviors but removes the agents v3.1 used for them: the
review agents and `finding-triage` became the single `code-reviewer`
pass (see [Upgrading to v4](#upgrading-to-v4)).

- **Two more gates.** Ship mode runs the built-in `/code-review` and
  `/security-review` beside the toolkit's own review (in v3.1, its
  review agents; in v4, `code-reviewer`), because each side catches
  what the other misses. A Claude Code version that lacks either one
  records the gate `N/A`, and the PR's risk stays above LOW.
- **An independent grader.** v3.1 added a `finding-triage` agent so
  that every gate's findings were graded cold, not by the session that
  wrote the code: it merged duplicates and tagged each finding
  introduced (the branch caused it) or existing. v4 removed it:
  `code-reviewer` does that grading in the same fresh-context pass, and
  a script checks each report.
- **A bounded fix loop.** Ship mode fixes introduced findings in at most
  two fix rounds, then one cleanup pass for LOW findings. Whatever is
  left goes into the PR's Unresolved findings list with a reason. A test
  the branch broke, or an introduced CRITICAL or HIGH finding, that is
  still open after the rounds stops the run. An attended run asks you
  what to do; an unattended run opens a draft PR titled `[BLOCKED]`.
  Existing problems, such as a vulnerable dependency the branch didn't
  touch, don't block the PR.
- **Unattended means said up front.** A run counts as unattended only
  when it is headless or you said at the start to work without stopping
  to ask. Otherwise ship mode asks at each point that needs a decision.
- **What to look at.** Every PR carries a Needs human review line, and
  gets the `needs-human-review` label (created if the repo lacks it)
  unless that line reads "nothing beyond a normal review". The ship
  report opens with a one-line Status.
- **PR descriptions** state the behavior before and after the change,
  show runtime output as evidence for non-UI changes, and link the issue
  the PR closes.
- **Issue numbers in names.** Work that comes from GitHub issue #N gets
  a branch named `<type>/gh-<N>-<slug>` and a task folder named
  `<YYYY-MM-DD>-gh-<N>-<slug>`.
- **Release mode** (`commit-push-pr`) builds the PR that promotes an
  integration branch such as `dev` to the default branch, and closes the
  work out after it merges. `dev-tasks` keeps a status line in each task
  folder until the work is released, and records every product decision
  with its options and trade-offs.

---

## Migrating from v2

v3.0.0 removed the generic `qa-runner` and `verify-app` agents. They
auto-detected ecosystems to guess test/verify commands; a small skill in
each repo that knows the *actual* commands is more reliable and feeds the
`/commit-push-pr` quality gates directly.

Create per-repo skills like `.claude/skills/qa/SKILL.md`:

```markdown
---
name: qa
description: Run this project's test suite and report failures.
---

Run `make test` (unit + integration). On failure, report the failing test
names and the relevant output. Never edit tests to make them pass.
```

And `.claude/skills/verify/SKILL.md` with the project's real build/run/smoke
steps. `/commit-push-pr` discovers these automatically. Without a qa
skill, the Tests gate runs the test command your `AGENTS.md` (or
`CLAUDE.md`) names, then the package scripts, and records `NOT RUN` only
when it finds none; without a verify skill, Runtime verification is
recorded `NOT RUN`. Either one raises the PR's risk level.

Also in v3.0.0: all three commands — `commit-push-pr`, `sharpen`, and
`review-plan` — moved from `commands/` to `skills/` (the `commands/`
directory is gone; the `/commit-push-pr`, `/sharpen`, and `/review-plan`
invocations still work). Note that the quality gates run at **PR
creation** (ship mode), not on every commit — intermediate task commits
stay fast and gate-free. `sharpen` now also fires proactively on detected
mistakes or inefficiencies, proposing harness improvements that are
applied only with explicit user consent. And `review-plan` rates plans
LOW/MEDIUM/HIGH/CRITICAL on the same scale as the pr-description risk
assessment, running its critique in a fresh-context subagent.

---

## Updating

Releasing a new version:

1. Bump `version` in `.claude-plugin/plugin.json` **and**
   `.claude-plugin/marketplace.json`
2. Open the bump as its own PR to `main` and merge it once CI passes (`main`
   takes no direct pushes). The marketplace serves the plugin from the GitHub
   repo, so changes that aren't merged are never picked up

Then update the installed copy from the CLI — the marketplace refresh
comes **first**, not as a fallback: the plugin is served from the
marketplace clone (`"source": "./"`), so refreshing that clone is what
actually fetches the new version:

```bash
claude plugin marketplace update rahul-claude-code-toolkit
claude plugin update claude-code-toolkit@rahul-claude-code-toolkit
```

(Restart Claude Code to apply.)

Or from inside Claude Code:

```
/plugin → "Manage and uninstall plugins" → claude-code-toolkit → "Update now"
```

If installed via marketplace with auto-update enabled, Claude Code pulls
new versions on startup.
