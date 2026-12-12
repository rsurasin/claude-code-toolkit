# claude-code-toolkit

Universal Claude Code plugin with agents and skills for development
workflow automation. Works across any language, framework, or
project type — Go, Python, Rust, TypeScript, Java, Ruby, C#, PHP, and more.

---

## What's Inside

### Agents (8) — auto-dispatched by Claude based on your request, except `finding-triage` (dispatched by ship and release mode, or on explicit request)

| Agent | What It Does |
|-------|--------------|
| `code-reviewer` | Parallel multi-axis review of the branch diff — bugs, change impact (removed behavior, callers), security, performance, design and conventions — with a verification pass, defined severities, and introduced/existing tags; callers (ship mode) may skip axes already covered by dedicated agents, and the report names any skipped axes |
| `security-auditor` | Deep OWASP-aligned security audit with language-aware vulnerability detection, installed-tool scanning, and confidence-scored false-positive filtering |
| `finding-triage` | Dispatched by ship and release mode (or on explicit request). Grades every gate's findings cold, so the author never grades its own work — severities on one scale, `/code-review` candidates verified, duplicates merged, introduced/existing tags, the fix-loop decision, the contained / not-contained call measured against the issue, not the diff, and each gate's verdict |
| `debugger` | Systematic hypothesis-driven bug investigation (read-only; can search the web for error messages and known issues) |
| `perf-audit` | Runtime perf of the codebase or a branch diff: startup time, re-renders, N+1 queries, event-loop blocking, bundle size, memory, concurrency, with introduced/existing tags |
| `doc-sync` | Audits docs against code and fixes documentation drift; in ship-mode gate mode it is report-only and scoped to the branch diff |
| `agent-sync` | Audits every agent harness's instruction files (`AGENTS.md`, `.agents/rules/`, `CLAUDE.md`, `.claude/` rules, Gemini, Cursor, Copilot) against the codebase, reports where they contradict each other, and checks the `AGENTS.md` / `.agents/rules` setup (files that hide `AGENTS.md` from Claude Code, an unlinked `.claude/rules`, rules Antigravity drops) |
| `cross-repo-audit` | Compares two related repos for contract breaks and doc conflicts |

> Test running and app verification are intentionally **not** shipped as
> generic agents — define a qa/verify skill in each repo's `.claude/`
> directory instead. See [Migrating from v2](#migrating-from-v2).

### Skills (6) — auto-loaded by Claude when context matches

| Skill | What It Does |
|-------|--------------|
| `commit-message` | Generates conventional commit messages from diffs |
| `pr-description` | Generates structured PR descriptions: current behavior in the Summary, new behavior in Changes, screenshots or runtime output as evidence, and a risk assessment (Low/Medium/High/Critical) computed from verification evidence and reversibility |
| `commit-push-pr` | Two-mode inner loop: fast atomic task commits (no gates), then gated PR creation — quality gates (repo tests/verify, review/security/perf/docs agents, and the built-in `/code-review` and `/security-review`) run once over the full branch diff, the `finding-triage` agent grades and merges their findings, introduced findings are fixed in at most two fix rounds plus one cleanup pass for LOW findings (what is left is listed in the PR as unresolved), and the PR opens with a risk assessment, a Needs human review line, and a `needs-human-review` label unless that line reads "nothing beyond a normal review". A test already failing on the base, or triage that failed twice, is a hard stop before any fix round; a test the branch broke that still fails, or an introduced CRITICAL or HIGH still open, is a hard stop after two rounds: an attended run asks, an unattended run opens a draft PR titled `[BLOCKED]`. The ship report opens with a one-line Status. Release mode (integration branch → default branch) lists the features merged since the last release with their release steps, and after the merge confirms the issues closed and marks the task folders released |
| `dev-tasks` | Maintains category-organized task files (plan/context/tasks) under `.claude/dev/` for cross-session memory, with a status line per task (`in progress` → `PR open (#N)` → `merged to <base> (<sha>), not released` → `released (<release PR #N>, <date>)`) and the release steps each feature needs. Every product decision reached in conversation is recorded in the same turn, with the options considered, their pros and cons, why the winner won, and the trade-offs accepted |
| `sharpen` | Proactively encodes a mistake or inefficiency (agent- or user-detected) into a permanent harness improvement — test, lint rule, `AGENTS.md` or `.agents/rules/` entry (`CLAUDE.md` or `.claude/rules/` in a Claude project) — always with user consent before touching the harness |
| `review-plan` | Fresh-context staff engineer critique of a plan before execution, with a LOW/MEDIUM/HIGH/CRITICAL risk level on the pr-description scale — fires proactively before non-trivial plans |

### Bundled (already in Claude Code — use alongside this plugin)

| Command | When to Use |
|---------|-------------|
| `/simplify` | After implementing a feature — reviews for code reuse, quality, efficiency; ship mode runs it as a pre-pass on any branch that changes code, commits its changes before the gates, and reports the outcome in the PR |
| `/batch` | Large-scale refactors across many files — parallelizes into 5-30 units |
| `/btw` | While Claude is working, provide it additional input |
| `/code-review` | Correctness review of the diff or branch with caller tracing and a removed-behavior audit — ship mode runs it as a gate alongside `code-reviewer`; `/code-review ultra` runs a multi-agent cloud review (user-triggered, billed — never run automatically) |
| `/security-review` | Security review of what the current branch introduces, each finding confirmed by a false-positive check — ship mode runs it as a gate alongside `security-auditor`, which adds tools and existing-code coverage |
| `/run` | Launch and drive the project's app to confirm a change works — build repo-local verify skills on top of it |
| `/init` | Generate a CLAUDE.md for a repo. In a repo with an `AGENTS.md`, merge the result into `AGENTS.md` instead of keeping it: a `CLAUDE.md` that doesn't link to or import `AGENTS.md` makes Claude Code ignore `AGENTS.md`. Keep a `CLAUDE.md` only as a link or an `@AGENTS.md` import with Claude Code-only lines (`@../AGENTS.md` from `.claude/CLAUDE.md`: imports resolve relative to the file that holds them) |
| Auto-memory / `/remember` | Personal, user-level lessons and preferences (not committed, invisible to teammates) — vs `sharpen` (repo-shared rules) and `dev-tasks` (repo-shared task state) |

> Availability varies by Claude Code version and surface. Where a
> built-in skill overlaps a toolkit agent (`/code-review` ↔
> `code-reviewer`, `/security-review` ↔ `security-auditor`), ship mode
> runs **both** as gates — each catches what the other misses. The
> agents bring installed tooling, existing-code coverage, performance,
> docs, test coverage, and the rules folders (`.agents/rules/` and
> `.claude/rules/`); `/code-review` traces
> callers and audits removed behavior; `/security-review` filters false
> positives hard but reports only what the diff introduces. The
> `finding-triage` agent, not the session that wrote the code, assigns
> severities, merges duplicates, and separates introduced findings
> (fixed before the PR) from existing ones (reported or filed).
> A built-in skill your Claude Code version lacks is recorded `N/A`
> (missing-tool gap), which keeps the PR's risk above LOW and goes on
> `Needs human review`. On a pure docs-only diff (excluding code,
> scripts, build/CI/dependency files, `.mdx`, `.svg`, `CODEOWNERS`,
> `.md` in a Docusaurus, VitePress or VuePress repo, symlinks and submodules,
> harness/instruction files in any case, anything under a dot-folder,
> and agent, skill, eval, and other prompt files; ship mode's Step 2
> has the full boundary), ship mode still runs `code-reviewer`,
> `doc-sync`, and repo Tests (when defined), and records inapplicable
> gates (`Runtime verification`, `perf-audit`, `security-auditor`,
> `/security-review`, `/code-review`, and `Tests` only when no test
> command is defined) as `N/A — docs-only diff`, which is not a
> verification gap and does not prevent LOW risk or trigger
> `Needs human review`.

---

## Language & Framework Support

Every agent auto-detects your project type and adapts accordingly. No configuration needed.

| Category | Supported |
|----------|-----------|
| **Languages** | Go, TypeScript/JavaScript, Python, Rust, Java, Kotlin, Ruby, C#, PHP, Elixir, Swift, C/C++ |
| **Frontend** | React, Next.js, Vue, Nuxt, Svelte, Angular, React Native, Expo |
| **Backend** | Express, Fastify, Django, Flask, FastAPI, Rails, Spring Boot, Laravel, Phoenix, ASP.NET, Gin, Actix |
| **Testing** | go test, jest, vitest, pytest, cargo test, JUnit, Gradle, RSpec, PHPUnit, dotnet test, mix test, swift test |
| **Databases** | PostgreSQL, MySQL, SQLite, MongoDB — via any ORM or query builder |
| **Build tools** | npm, Cargo, Gradle, Maven, Make, CMake, Mix, pip, Bundler, Composer |

Monorepos with multiple sub-projects are handled by running parallel subagents per project.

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

Hooks should live in each project's `.claude/hooks/hooks.json` — not in a
universal plugin. They should be precise, project-specific, and fail loud.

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
"review my changes"              → code-reviewer agent (add /code-review for a second, independent pass)
"why is this broken"             → debugger agent
"security audit"                 → security-auditor agent (add /security-review for a high-precision diff-only pass)
"check performance"              → perf-audit agent
"sync the docs"                  → doc-sync agent
"update the agent instructions"  → agent-sync agent
"compare these two repos"        → cross-repo-audit agent
```

For "run the tests" or "verify the app works", define qa/verify skills in
each repo's `.claude/` directory — see [Migrating from v2](#migrating-from-v2).

### Skills activate automatically

```
"write a commit message"         → commit-message skill
"generate a PR description"      → pr-description skill (with risk assessment)
"commit this"                    → commit-push-pr skill (commit mode: fast atomic commit + push)
"ship this / open a PR"          → commit-push-pr skill (ship mode: gates over full branch diff, then PR)
"promote dev to main"            → commit-push-pr skill (release mode: feature list + release steps in the release PR)
"the release PR merged"          → commit-push-pr skill (release mode: confirm issues closed, close out task folders)
"let's plan the logging feature" → dev-tasks skill (creates .claude/dev/features/<date>-<slug>/)
"let's plan GitHub issue #31"    → dev-tasks skill (creates .claude/dev/features/<date>-gh-31-<slug>/)
"catch me up"                    → dev-tasks skill (reads existing task files)
"no, do it this way" (a correction) → sharpen skill (proposes a harness rule; asks consent first)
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
2. Plan: Use Plan Mode; the `review-plan` skill critiques the plan in a
   fresh-context subagent before executing (LOW/MEDIUM/HIGH/CRITICAL —
   CRITICAL means reconsider the approach)
3. Implement: Let Claude work in auto-accept mode. Whenever you settle a
   product question along the way, `dev-tasks` records the decision in
   the task's `context.md` in the same turn: options, pros and cons, why
   it won, trade-offs, and when to revisit it
4. Polish: `/simplify` after completing a feature (ship mode also runs
   it as a pre-pass on code changes)
5. Commit per task: `/commit-push-pr` — commit mode makes a fast, atomic
   commit (one task = one commit) and pushes; no gates, no PR
6. Ship: when the feature is complete, "open a PR" — ship mode runs the
   quality gates once over the full branch diff (your repo's qa/verify
   skills, the code review, security, performance, and docs agents, and
   the built-in `/code-review` and `/security-review` side by side; on a
   pure docs-only diff, as bounded above, `code-reviewer`, `doc-sync`,
   and repo Tests still run while inapplicable gates record
   `N/A — docs-only diff` without raising risk or requiring human
   review),
   has the `finding-triage` agent grade every reviewer's findings into
   one list, fixes the introduced findings it marks must fix or
   contained (at most two fix rounds, then one cleanup pass for LOW
   ones) and lists the rest in the PR with a reason, reports or files
   existing ones, then opens a PR with a risk assessment and a Needs
   human review line. The PR gets the `needs-human-review` label
   unless that line reads "nothing beyond a normal review". If a test
   already fails on the base, or triage failed twice (so nothing
   graded the findings), or after two fix rounds a test the
   branch broke still fails or an introduced CRITICAL or HIGH is still
   open, no mergeable PR opens: ship mode asks you, or opens a `[BLOCKED]` draft when the
   run is unattended (headless, or told up front not to stop and ask).
   The task
   folder's status moves to `PR open (#N)`, then to
   `merged to <base> (<sha>), not released` once the PR merges into an
   integration branch
7. Learn: the `sharpen` skill fires on any mistake or correction — agent-
   or user-detected — and proposes a permanent harness improvement,
   applying it only with your consent (`/sharpen` still works explicitly)

### Weekly Maintenance
1. `doc-sync` agent: "sync documentation with current code"
2. `agent-sync` agent: "update the agent instruction files"
3. `cross-repo-audit` agent: "check consistency between repos"

### Before Releases
1. Your repo's qa skill/agent: "run all tests"
2. `security-auditor` agent: "full security audit"
3. `perf-audit` agent: "performance audit before release"
4. Your repo's verify skill/agent: "full verification"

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
├── .claude-plugin/
│   ├── plugin.json                  # Plugin manifest
│   └── marketplace.json             # Distribution catalog
├── .github/
│   └── workflows/
│       └── ci.yml                   # CI: repo consistency check + unit tests on pushes and PRs to main
├── agents/
│   ├── code-reviewer.md             # Parallel multi-axis code review
│   ├── security-auditor.md          # Deep security audit (OWASP-aligned)
│   ├── finding-triage.md            # Independent triage of ship-mode gate findings
│   ├── debugger.md                  # Systematic bug investigation
│   ├── perf-audit.md                # Runtime performance analysis
│   ├── doc-sync.md                  # Documentation parity auditor
│   ├── agent-sync.md                # Agent instruction file auditor
│   └── cross-repo-audit.md          # Cross-repo consistency checker
├── skills/
│   ├── commit-message/
│   │   ├── SKILL.md                 # Git conventional commit generator
│   │   └── scripts/
│   │       ├── check-commit-msg.js  # Conventional commit & dev-tasks/staged-file validator
│   │       └── commit-message.test.js # Unit tests for check-commit-msg.js
│   ├── pr-description/
│   │   ├── SKILL.md                 # PR description generator w/ risk assessment
│   │   └── scripts/
│   │       ├── verify-risk-level.js # Deterministic Risk Level & qualifier calculator/verifier
│   │       ├── check-pr-body.js     # .env*/secret scanner, format & consistency checker
│   │       └── pr-description.test.js # Unit tests for pr-description scripts
│   ├── commit-push-pr/
│   │   ├── SKILL.md                 # Two-mode commit → PR inner loop
│   │   ├── ship-mode.md             # Gates, triage, PR (read in ship and release mode)
│   │   ├── fix-loop.md              # What is fixed before the PR opens, and when to stop (read in ship mode)
│   │   ├── release-mode.md          # Release PR + post-merge closeout (read in release mode)
│   │   └── scripts/
│   │       ├── validate-triage.js   # finding-triage output invariant checker
│   │       ├── ship-context.js      # gh pr create flags & diff inspector (/simplify, gate scope, harness files, instruction files)
│   │       └── commit-push-pr.test.js # Unit tests for commit-push-pr scripts
│   ├── dev-tasks/
│   │   ├── SKILL.md                 # Task-specific cross-session context
│   │   └── scripts/
│   │       ├── dev-tasks.js         # Status scanner, folder-path builder, and release PR mapper
│   │       └── dev-tasks.test.js    # Unit tests for dev-tasks.js
│   ├── sharpen/
│   │   └── SKILL.md                 # Mistake → harness improvement loop (consent-gated)
│   └── review-plan/
│       └── SKILL.md                 # Fresh-context plan critique with risk rubric
├── docs/
│   └── agentic-loop.html            # Visual overview of the workflow and ship mode's fix loop
├── evals/                           # Behavioral eval cases (claude plugin eval layout)
├── scripts/
│   ├── check-repo.js                # Repo consistency checker (manifests, frontmatter, evals, README, Severity Scale)
│   └── check-repo.test.js           # Unit tests for check-repo.js
├── .gitignore
├── AGENTS.md                        # Guidance for coding agents working on this repo (Claude Code 2.1.277+ reads it when no CLAUDE.md exists)
└── README.md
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
   know the project's real commands, alongside every available reviewer
   (the toolkit agents and the built-in `/code-review` and
   `/security-review`) — before a PR opens, and the PR carries a risk
   assessment showing exactly what was and wasn't verified.
   Verification 2-3x the quality of unverified work.

3. **Vanilla over complex.** The agents handle post-implementation analysis
   (review, test, debug, audit). They don't try to control how Claude
   implements features — that's what `AGENTS.md` (or `CLAUDE.md` in a
   Claude project) and Plan Mode are for.

---

## Upgrading to v4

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
- **More PRs get the `needs-human-review` label.** Ship mode's Needs
  human review line now names every harness file a PR changes
  (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, anything under `.agents/`,
  `.claude/`, `.gemini/` or `.cursor/`, `.cursorrules`, the Copilot,
  Windsurf and Cline rule files, and lint config), so any PR that touches one gets the
  label, even when every gate passes.
- **The fix loop can correct facts in instruction files.** In gate
  mode, `doc-sync` reports instruction-file claims that no longer match
  the code, and the fix loop may correct them: facts only (a command, a
  path, a version), never a rule, decision or workflow. Each such edit
  is marked `(fix loop)` on the Needs human review line.
- **`plan.md` no longer changes after planning.** `dev-tasks` records
  later decisions, and scope additions the user accepts, in
  `context.md` only, as decision records with no Key Decisions link;
  scope creep and unplanned work the task doesn't take on, and review
  findings marked not contained, go under a new `## Plan Changes`
  section there. `finding-triage` reads the
  decision records made before ship mode's review started as scope.
- **Out-of-scope MEDIUM findings are no longer fixed automatically.**
  With two or more introduced MEDIUMs, `finding-triage` used to mark
  them all must fix. A MEDIUM that asks for behavior the issue never
  captured is now `not contained: scope`, listed in the PR for you to
  decide, and doesn't count toward the two. CRITICAL and HIGH findings
  are still fixed regardless.

## Upgrading to v3.1

v3.1.0 removes nothing and renames nothing, so no setup changes are
required. What changes is how ship mode reviews a branch and opens a PR.

- **Two more gates.** Ship mode runs the built-in `/code-review` and
  `/security-review` beside the toolkit's review agents, because each
  side catches what the other misses. A Claude Code version that lacks
  either one records the gate `N/A`, and the PR's risk stays above LOW.
- **An independent grader.** The new `finding-triage` agent grades every
  gate's findings, not the session that wrote the code. It merges
  duplicates and tags each finding introduced (the branch caused it) or
  existing. It runs on opus once per ship run, and again after each fix
  round and the closing review, so up to four times.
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
steps. `/commit-push-pr` discovers these automatically; if a repo has
neither, its gates are recorded as `NOT RUN`, which raises the PR's risk
level.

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
2. Commit and push to `main` — the marketplace serves the plugin from the
   GitHub repo, so unpushed local changes are never picked up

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
