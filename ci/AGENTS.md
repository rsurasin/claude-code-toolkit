# ci/AGENTS.md

Guidance for changing the shared CI review, the `commit-push-pr` loop that acts
on it, and this repo's workflows. The root `AGENTS.md` still applies.

## Structure

- `ci/` — the shared CI review, run on every PR here and in the repos that
  use this toolkit (`templates/ci.yml` is their starter workflow; they pin
  a commit SHA). `action.yml` runs one round: `ci-review.js prepare` writes
  what the reviewer reads as files, the model follows `reviewer.md` with no
  shell and writes a JSON report, `check` sends a bad report
  back once, and `publish` grades and posts it. `close-threads` closes the
  threads of resolved findings. The App's tokens that write exist only after
  the model is done: the one that posts can't write the repo's contents, and
  the one that can, which GitHub requires, only closes threads. With
  `private_security_reports` (on here, off by default) two more cover security
  advisories alone. The one that reads them is the only App token before the
  model, which doesn't start until it is revoked. `pr-body/` is the PR body
  check. Zero-dependency `scripts/*.js` with `node:test` suites:
  - `review-round.js` grades a round: all of GitHub's data in, everything to
    post out. It uses `risk.js` (the rubric, one-way doors, and the code
    owners' `/accept`, `/two-way` and `/verified` comments), `publish.js`
    (the round comment and its hidden state, the scope log, threads),
    `untrusted.js` (cleans outside text) and `overview.js` (the one comment
    that follows the PR across rounds)
  - `review-report.js` (the report's format, and its findings against the
    diff), `docs-only.js` (is a diff only docs?) and `secrets.js` (the scan of
    everything about to be public)
  - `pins.js` (does a PR by Dependabot change nothing but pinned actions, each to
    the commit its version tag names?)
  - `private-report.js` (the details a PR withholds, to and from one private
    vulnerability report per PR)
  - `github.js` (the API client), `transcript.js` (the session record: every
    tool call the review made), `pr-body.js`, and `pr-data.js` (records what
    the verify skill ran in the PR body)
  - `replay/`: a real PR's saved data, run by `replay.test.js`; a commit's
    real checks from two runs, for `github.test.js`; `build-pr.js`, which
    builds the `ci-reviewer-*` eval cases' PRs; and `fake-gh.js` with
    `build-shop.js`, the `gh` and the repo that `pr-loop.test.js` and every
    eval case with a `shop.json` run against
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
- `.github/workflows/new-model.yml` runs `scripts/new-model.js` weekly: it opens
  an issue when Anthropic's public SDK lists a newer Opus than `ci/action.yml`
  reviews with. Changing the model stays a normal PR, which that model reviews.

## Deliberate Design Decisions (Do Not Undo)

- **The model supplies data, scripts decide.** CI's reviewer writes a JSON
  report and scripts check it, grade the round, compute the risk and write
  the comments; `pr-loop.js` reads the round's hidden state, never its
  prose. Parsing model-written markdown with regexes rejected correct
  reviews over formatting, and fixing one parsing rule kept opening another
  (#43). Keep the rules in `review-report.js`, in one copy. The authoring
  session never writes or edits a report: in the #43 evals, sessions given a
  rejected report patched it by script.
- **First grades hold.** CI's reviewer grades cold, and scripts hold each
  finding's first grade: a later round may raise it, never lower it or re-tag it
  existing; a disagreement reaches the human as `disputed`.
- **Withheld security findings go to a private report, else are found again
  locally.** On a public repo CI says on the PR only that there is one. Where
  `private_security_reports` is on, the details go to a private vulnerability
  report: the loop reads them through the user's `gh` login, and the next round's
  reviewer gets them back, so an ID always means one problem. Without them
  (off, not sent, not readable) the loop runs `/security-review` in a
  subagent to find it, and stops for the user if it can't. A failed send never
  changes the review's result. Existing findings join a report but never open
  one, since every PR reports them again and GitHub allows few reports a day.
  A person closes the report: `commit-push-pr` offers to after the merge, and
  does it only on a yes. Beyond the report, the details go in the gitignored
  `context.md` and nowhere else.
- **Dependabot's PRs pass by script, and a person merges them.** They get no
  secrets, and a model review of a moved pin is wasted tokens. `review` passes
  one only if every changed line is an action's SHA and its version comment
  (`pins.js`, in any YAML file: most pins are in `ci/action.yml`) and the SHA
  is the commit that version's tag names in the action's own repo, and
  `pr-body` passes it unread. An update that needs another edit goes in a
  person's own PR, with the normal review. Never auto-merge one: read the
  release notes it links. A green `claude-code-action` PR hasn't run the new
  version; the next PR on top of it does. Its review job says what to compare
  first. Alerts are off: GitHub makes none for an action pinned by SHA.
