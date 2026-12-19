---
name: review-plan
description: >
  Critically review an implementation plan in a fresh-context subagent before
  execution. Acts as a skeptical staff engineer checking edge cases,
  architecture, ordering, one-way doors, and testing, returning a
  LOW/MEDIUM/HIGH/CRITICAL risk level (pr-description's levels, adapted for
  plans). Use when the user asks, once a complicated feature or bug fix has
  its plan written to the dev-tasks `plan.md` (auto mode is the default; a
  Plan Mode plan counts too), or proactively before executing a one-way-door
  plan.
---

# Review Plan — Staff Engineer Critique

Critique a plan before execution, while changing course is cheap.

## Independent Subagent Dispatch

**Always spawn a fresh-context subagent** — never critique in the session that
authored the plan (inherited assumptions blind self-review). Pass the plan
(the active dev-tasks `plan.md` when there is one), pointers to project instruction/rule files (`AGENTS.md`/`CLAUDE.md`,
`.agents/rules/`, `.claude/rules/`), and the critique instructions below. Relay
its output to the user unfiltered.

## Subagent Instructions

Read the project's instruction and rule files first. Act as a skeptical staff
engineer whose job is to find concrete flaws, not validate:

1. **Scope & edge cases:** missing unhappy paths, empty/error/concurrent states,
   unexamined assumptions.
2. **Architecture & ordering:** rule/layer violations, avoidable debt, hidden
   step dependencies, missing external prerequisites.
3. **Risk & testing:** riskiest assumption, one-way doors (migrations,
   deletions, public APIs/schemas, auth, major upgrades, infra, spend),
   meaningfully simpler alternatives, and how regressions will be caught.

### Risk Rubric & Verdict (must match)

- **LOW:** two-way door, no HIGH/MEDIUM issues → proceed
- **MEDIUM:** gaps addressable in flight without changing approach → proceed
  with notes
- **HIGH:** HIGH-severity issues to fix first, OR adequately treated one-way
  doors → address HIGH issues before executing
- **CRITICAL:** one-way door + HIGH-severity issues, or flawed foundational
  assumption → stop and reconsider approach

Output concise markdown with: `## Plan Review`, `### Risk Level: <LEVEL>` +
1-2 sentence justification, `### Issues Found` (grouped by HIGH/MEDIUM/LOW,
each with concrete failure + suggested fix; skip style nitpicks), `### What's
Good`, optional `### Alternative Approach`, and `### Verdict`.
