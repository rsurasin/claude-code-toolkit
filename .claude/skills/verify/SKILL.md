---
name: verify
description: Verify a change to this repo by running what it changed, and record the result in the PR body for the CI review. Use before opening or updating a PR here, when asked to verify a change, and whenever commit-push-pr needs this repo's runtime verification.
---

# Verify this repo

The unit tests run in the `check` job. This proves the changed part works
when it runs for real. A PASS means it ran, on the commit you are about to
push; never record one for something you didn't run.

## 1. Pick the proof

List the changed files (`git diff --name-only origin/main...HEAD`). Every
row that matches needs its proof:

| Changed | Proof |
|---|---|
| `skills/`, `agents/` | the eval cases that cover the changed behavior (`evals/README.md` lists what each case asserts) |
| `ci/scripts/` | the replay: `node --test ci/scripts/replay.test.js` |
| `skills/commit-push-pr/scripts/pr-loop.js` | the `pr-loop-*` eval cases, and `pr-loop.js wait` against a real merged PR (it only reads) |
| `ci/replay/fake-gh.js`, `ci/replay/build-shop.js` | every eval case with a `shop.json` (`ls evals/*/shop.json`) that uses what changed, the `dev-tasks-*` and `release-mode-*` ones too |
| `ci/reviewer.md` | the `ci-reviewer-*` eval cases |
| `.github/workflows/`, `ci/**/action.yml` | a real run, which exists only once the PR is open: step 3 |
| `evals/` | the changed cases themselves |
| only `README.md` or another plain `.md` file | none: record nothing, and the review calls it N/A |
| `AGENTS.md`, `REVIEW.md`, `docs/*.html`, the PR template, this skill | nothing covers these alone: `NOT RUN`, unless you exercised the change and can say how. Beside other changes they don't lower the result |

If a changed behavior has no case, the result is `NOT RUN`, naming what
nothing covers. Say so rather than running something nearby; adding the
case is usually part of the change.

## 2. Run it

Evals run on the user's subscription, so run only the cases you picked, once
each. The flags, and why `TMPDIR` is set, are in `evals/README.md`:

```bash
mkdir -p ~/.cache/eval-tmp
TMPDIR=$HOME/.cache/eval-tmp claude plugin eval . --case '<case or glob>' --runs 1 --ablation none --no-publish --judge-model claude-opus-5-5 --allow-tools Bash Write Edit
```

In a cloud session (`CLAUDE_CODE_REMOTE=true`), the sandbox that runs the cases
needs two packages first: `command -v bwrap socat || (apt-get update && apt-get
install -y bubblewrap socat)`.

Add `--scaffold` for every case with a `scaffold_script` in its `case.yaml`
(`grep -l scaffold_script evals/*/case.yaml`). The `ci-reviewer-*` graders need
no judge. If a case fails, read its transcript before anything else: a broken
setup (a read-only scratch folder, a rate limit) is `NOT RUN`, a wrong result
is a failure to fix. Never loosen a grader to pass. A case that passes only on
a second try is reported as that.

The overall result is `PASS` only if every proof you picked passed. The
workflow row doesn't count against it: it has its own confirmation.

## 3. Record it

```bash
node ci/scripts/pr-data.js --body-file <body.md> --runtime PASS --ran "<cases and commands, with the commit>"
```

Run it on the body before `gh pr create`. For an open PR, fetch the body with
`gh pr view <N> --json body -q .body`, run it, and send it back with
`gh pr edit <N> --body-file` (in a cloud session, the `gh api` calls that
commit-push-pr names). Use `--runtime "NOT RUN"` with the reason
otherwise.

For a workflow change, tell the user what to look at in the PR's own run
(which jobs, which comments). They confirm it in a PR comment, `/verified
<what ran>`, and re-run the review job. Post it for them only when they tell
you to in so many words; a later push that changes a workflow needs a new one.
