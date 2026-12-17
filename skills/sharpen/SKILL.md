---
name: sharpen
description: >
  Bidirectionally improve the repo's agent harness: encode recurring mistakes
  or friction into minimal permanent guards (tests, lint rules, AGENTS.md /
  .agents/rules/) OR prune stale, redundant, or hobbling rules. Fires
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
`.claude/rules/`, lint config, guard tests) **without explicit user approval in
this conversation** (prior consent for another artifact does not carry over).
Batch multiple observations into one concise proposal:

```
## Sharpening opportunity
**Action:** add | tighten | prune
**Observed:** [mistake, friction, or hobbling/stale rule]
**Target:** [exact real file path]
**Draft:** [minimal diff or removal rationale]

Apply to the harness? (yes / edit / no)
```

If declined, drop it and do not re-propose in the same session.

## Choosing the Minimal Artifact

- **Prefer enforceable guards over prose:** a unit test or lint rule beats an
  instruction-file sentence. If adding prose, keep it ≤3 lines stating what NOT
  to do, what TO do, and why (longer domain rules go in a rules file). Check
  for existing or contradicting rules first.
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
