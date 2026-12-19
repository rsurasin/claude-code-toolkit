# Review rules for this repo

The CI review job reads this file from the base branch. Keep it to what
matters here.

- **What failure means here:** a harness change that lets a broken or
  risky PR merge unnoticed in a repo that uses this toolkit, for example a
  gate that silently stops running, a weakened test, or a rule that stops
  reaching the agent. That is always HIGH.
- **Severity:** CRITICAL, HIGH, MEDIUM, LOW, defined by consequence as in
  `skills/pr-description/SKILL.md` → Severity Scale.
- **Evidence:** a claim about behavior needs a file and a line.
- **Patterns:** if a bug is part of a pattern, say so, so every case gets
  fixed.
- **When these change, check these:**
  - a skill or agent is added, renamed or removed: `README.md` (tables and
    tree), `AGENTS.md` (Structure), `docs/agentic-loop.html` and
    `evals/README.md` all still match;
  - a skill's contract changes: its eval case changes in the same PR;
  - `AGENTS.md`, `.claude/`, `.agents/`, `.github/` or this file changes:
    list it on "Needs human review".
- **Tests:** a PR that deletes, skips or loosens a test is HIGH unless the
  PR says why and the maintainer agreed.
- **Skip:** lockfiles, generated files, and anything the `check` job already
  checks.
- **Style and naming are LOW. Report five of those at most.**
