---
name: sharpen
description: >
  Bidirectionally improve the repo's agent harness: encode recurring mistakes
  or friction into minimal permanent guards (deny rules, hooks, CI checks,
  tests, lint rules, AGENTS.md / .agents/rules/) OR prune stale, redundant, or
  hobbling rules. Fires
  proactively on corrections or self-detected mistakes, and always requires
  explicit user consent before editing any harness file.
---

# Sharpen — Bidirectional Harness Loop

Use proactively whenever a *recurring class* of mistake, user correction, or
repeated friction appears — or when an existing harness rule causes friction,
duplicates native model behavior, or is stale. Personal preferences belong in
auto-memory; team-enforceable repo guards belong here.

## Consent Gate (Absolute)

**Never modify any harness file** (`AGENTS.md`, `CLAUDE.md`, `.agents/rules/`,
`.claude/rules/`, `.claude/settings.json`, hook scripts, CI workflows, lint
config, guard tests) **without explicit user approval in
this conversation** (prior consent for another artifact does not carry over).
Batch multiple observations into one concise proposal:

```
## Sharpening opportunity
**Action:** add | tighten | prune
**Observed:** [mistake, friction, or hobbling/stale rule]
**Guard:** deny rule | hook | CI check | test | lint rule | prose (judgment call)
**Target:** [exact real file path; for a non-prose guard, also the one-sentence instruction-file line]
**Draft:** [minimal diff or removal rationale]

Apply to the harness? (yes / edit / no)
```

If declined, drop it and do not re-propose in the same session. If approved
but a deny rule or permission setting blocks the write (a repo may deny edits
to `.claude/settings*.json` or hook scripts), stop and give the user the exact
diff to apply; never route around the block with Bash or another tool.

## Choosing the Minimal Artifact

- **Prefer enforceable guards over prose:** a never or always in an
  instruction file is still up to the model. Pick the guard by asking "if
  Claude gets this wrong once, can you take it back?"
  - No (discarded uncommitted work, a merge, a publish, a secret read into the
    transcript): a deny rule in `.claude/settings.json` `permissions.deny`,
    which rejects the call before it runs.
  - Yes, but it has to hold every time: a test or lint rule for a code
    pattern, a CI check for anything that must pass before merge however the
    session was set up, or a hook for a step every session takes (such as a
    `Stop` hook that runs the checks).
  - Yes, and it needs judgment: prose.

  A deny rule counts in every session, so a rule that holds for one skill or
  subagent only stays prose in that skill. Beside a deny rule, hook, or CI
  check, keep one plain sentence in the instruction file saying what and why,
  because other harnesses and Project threads don't load
  `.claude/settings.json`. Keep prose ≤3 lines stating what NOT to do, what TO
  do, and why (longer domain rules go in a rules file). Check for existing or
  contradicting rules first.
- **Prune & unhobble:** when a rule is stale, overly prescriptive, or hurts
  frontier models without catching real bugs, propose deleting or slimming it
  (suggest `/doctor prompt-audit` for a full harness audit).

## Target File Rules (Cross-Harness)

- **Source of truth:** in a repo with `AGENTS.md`, target `AGENTS.md` (root or
  nested beside the covered code) and `.agents/rules/*.md`. In a repo with no
  `AGENTS.md` (Claude project), target `CLAUDE.md` / `.claude/CLAUDE.md` and
  `.claude/rules/*.md`. With no instruction file at all, propose `AGENTS.md`.
- **Edit real paths, never symlinks** (`ls -l` to check; when `.claude/rules`
  links to `../.agents/rules`, edit `.agents/rules/`).
- **Rules link & headers:** before proposing a new `.agents/rules/*.md` file,
  start it with a `trigger:` header (`always_on`, or `glob` with `globs:`) for
  Antigravity plus `paths:` for Claude Code scoping. Check `ls -l .claude/rules`
  — if missing or a real folder, warn that Claude Code won't load the rule and
  offer `mkdir -p .claude && ln -s ../.agents/rules .claude/rules` (after
  moving any rules out of a real `.claude/rules` folder) in the proposal.
- **Claude-only rules & shadowing:** a rule naming Claude-only skills (e.g.
  `/security-review`) belongs in a `CLAUDE.md` importing `AGENTS.md`
  (`@AGENTS.md` at root, `@../AGENTS.md` in `.claude/CLAUDE.md`) if one exists;
  otherwise propose in `AGENTS.md` and note the import option. If a `CLAUDE.md`,
  `.claude/CLAUDE.md`, `CLAUDE.local.md`, or parent `CLAUDE.md` shadows
  `AGENTS.md` (not a symlink or valid import), warn the user and let them pick.
  Never put team rules in `CLAUDE.local.md`.

After approval, apply the minimal change, run affected tests/linters to verify,
and report what changed and what class of problem it prevents or removes.
