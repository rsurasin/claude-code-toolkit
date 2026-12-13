---
name: commit-message
description: >
  Generate Conventional Commits messages from staged changes or diffs with
  deterministic validation and strict dev-tasks separation. Use when committing
  code or writing a commit message.
---

# Commit Message Skill

Generate concise Conventional Commits messages from `git diff --staged` (or
the provided diff):

```
<type>(<scope>)[!]: <imperative subject, lowercase start, no period, <=72 chars>

<optional body wrapped at 72 chars explaining WHAT changed and WHY>

<optional BREAKING CHANGE: footer when breaking — must pair with !>
```

## Hard Rules

- **Zero dev-tasks trace:** `.claude/dev/` is gitignored working state — never
  include `.claude/dev/` paths, dev-tasks task IDs, or bookkeeping mentions
  ("update dev-tasks", "sync task context"). External tracker IDs (GitHub `#N`,
  Jira keys) are fine.
- **Deterministic validation:** when `node` is available, validate the drafted
  message (and staged hygiene) using a single-quoted heredoc so backticks and
  `$(...)` stay literal:

```bash
node <skill-dir>/scripts/check-commit-msg.js --file - --check-staged <<'EOF'
<message>
EOF
```

This script enforces Conventional Commits syntax, `<=72`-char subject, lowercase
start, no vague subjects or redundant `fix(bug)` scope, no trailing period, `!`
matching `BREAKING CHANGE:`, zero `.claude/dev/` or bookkeeping trace, and no
forbidden staged files (`.env*`, `.claude/dev/`, build artifacts). Verify by
hand: imperative mood, no dev-tasks IDs, and 72-char body wrap. Fix every
failure before committing.
