'use strict';

// A real pull request through the review scripts: what GitHub's API returned
// for it (ci/replay/), not made-up input, from round 1 to a clean check.
// Then the `ci-reviewer-*` eval cases' pull requests, built without a model.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('../replay/build-pr');
const pub = require('./publish');
const { runRound } = require('./review-round');
const { renderOverview } = require('./overview');
const { commits, input: saved, reports } = require('../replay/pr-71.json');

const RAN = pub.writeAuthorData(saved.pr_body, { runtime_verification: 'PASS', runtime_ran: 'the changed evals' });
const at = (minute) => `2026-12-24T10:0${minute}:00Z`;

test('PR #71 replayed: two rounds, the maintainer\'s agreement, and a clean check', () => {
  const comments = [...saved.comments];
  const run = (over) => runRound({
    ...saved, failure: null, bot_login: 'claude-reborn', docs_only: false, only_workflows: false, changed_since: {}, check_result: 'success', new_threads: {}, private_report: null,
    pr_body: RAN, comments, comments_total: comments.length, head_sha: commits.round1, pr_head_sha: commits.round1, ...over,
  });
  const post = (type, login, body, minute) => comments.push({ id: `IC_${minute}`, author: { __typename: type, login }, body, createdAt: at(minute), lastEditedAt: null });

  // The App's older, edited review comment on this PR is no round.
  const plan = run({ report: reports.round1 });
  assert.deepStrictEqual([plan.status, plan.round, plan.risk.label], ['blocked', 1, 'HIGH (findings)']);
  assert.deepStrictEqual(plan.inline.map((c) => `${c.id} ${c.path}:${c.start_line || c.line}-${c.line}`), [
    'F1 evals/commit-mode-no-gates/graders/criteria.md:21-22',
    'F2 evals/README.md:242-242',
    'F3 skills/dev-tasks/SKILL.md:105-106',
  ]);
  const r1 = run({ report: reports.round1, new_threads: { F1: 'T1', F2: 'T2', F3: 'T3' } });
  assert.match(r1.comment, /- \d+ harness files? changed: `AGENTS\.md`/);
  assert.match(r1.comment, /evidence: traced · reversible/);
  post('Bot', 'claude-reborn', r1.comment, 1);

  const second = { head_sha: commits.round2, pr_head_sha: commits.round2, changed_since: { [commits.round1]: ['evals/README.md', 'skills/dev-tasks/SKILL.md'] } };
  const r2 = run({ ...second, report: reports.round2 });
  assert.deepStrictEqual([r2.status, r2.round, r2.fix_rounds], ['blocked', 2, 1]);
  assert.deepStrictEqual(r2.resolve_threads.map((t) => t.thread), ['T2', 'T3']);
  assert.doesNotMatch(r2.comment, /PR body was edited|was edited after round 1/);
  post('Bot', 'claude-reborn', r2.comment, 2);

  post('User', 'rsurasin', '/accept F1 I agree to the looser grader', 3);
  const r3 = run({ ...second, report: null });
  assert.deepStrictEqual([r3.status, r3.round, r3.fix_rounds, r3.risk.label], ['clean', 3, 1, 'HIGH (findings)']);

  const url = 'https://github.com/rsurasin/claude-code-toolkit/pull/71';
  const overview = [r1, r2, r3].reduce((previous, result) => renderOverview({ previous, result, sha: commits.round2, url, record: '' }).body, null);
  assert.deepStrictEqual(overview.match(/^- ~~\*\*F\d/gm), ['- ~~**F2', '- ~~**F3']);
  for (const r of [r1, r2, r3]) assert.ok(r.comment.length < pub.COMMENT_LIMIT);
});

test('every ci-reviewer eval case builds the pull request its prompt describes', async () => {
  const evals = path.join(__dirname, '../../evals');
  const cases = fs.readdirSync(evals).filter((name) => name.startsWith('ci-reviewer-'));
  assert.ok(cases.length > 0);
  for (const name of cases) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-pr-'));
    try {
      await build(path.join(evals, name), dir);
      const read = (file) => fs.readFileSync(path.join(dir, 'review', file), 'utf8');
      assert.match(read('diff.patch'), /^diff --git/, name);
      assert.ok(fs.existsSync(path.join(dir, 'reviewer.md')) && fs.existsSync(path.join(dir, 'pr/.git')), name);
      const second = JSON.parse(read('run.json')).kind === 're-review';
      assert.strictEqual(second, ['ci-reviewer-private-findings', 'ci-reviewer-second-round'].includes(name), name);
      if (second) assert.match(read('previous-rounds.md'), /F1[\s\S]*F2[\s\S]*Findings as stored/);
      const kept = fs.existsSync(path.join(dir, 'review/private-findings.md'));
      assert.strictEqual(kept, name === 'ci-reviewer-private-findings', name);
      if (kept) {
        assert.match(read('private-findings.md'), /### F1 \[HIGH\][\s\S]*### F2 \[HIGH\]/);
        assert.doesNotMatch(read('previous-rounds.md'), /lib\//, 'the public round says nothing about them');
      }
      // The answer is not in what the reviewer reads.
      assert.ok(!fs.existsSync(path.join(dir, 'review/report.json')), name);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});
