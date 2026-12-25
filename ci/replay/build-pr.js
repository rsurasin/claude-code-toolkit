#!/usr/bin/env node
'use strict';

/**
 * Builds the pull request a `ci-reviewer-*` eval case describes, for the
 * reviewer to review with the real ci/reviewer.md: `pr/` is the checkout and
 * `review/` the input folder, written by the same code as in the review job.
 *
 *   node build-pr.js <case folder> [<where to build it>]
 *
 * The case's `pr.json`:
 *   body, issue   the PR's text
 *   commits       [{ message, files, delete }], `files` being a folder of the
 *                 case copied over the tree. The first commit is the base.
 *   round1        optional { commits, report, private }: the round posted when
 *                 the PR had that many commits, whose report the scripts
 *                 render. With `private`, the security details it withholds
 *                 went to a private report, and the reviewer gets them back
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { diffShape, earlierDetails, writeReviewerFiles } = require('../scripts/ci-review');
const { runRound } = require('../scripts/review-round');
const pub = require('../scripts/publish');
const { send } = require('../scripts/private-report');

const REPO = path.join(__dirname, '..', '..');

async function build(caseDir, into) {
  const spec = JSON.parse(fs.readFileSync(path.join(caseDir, 'pr.json'), 'utf8'));
  const pr = path.join(into, 'pr');
  const dir = path.join(into, 'review');
  fs.mkdirSync(pr, { recursive: true });
  fs.mkdirSync(dir);
  fs.copyFileSync(path.join(REPO, 'ci', 'reviewer.md'), path.join(into, 'reviewer.md'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Dev', '-c', 'user.email=dev@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: pr, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-q', '-b', 'main');
  const shas = spec.commits.map(({ message, files, delete: gone = [] }, i) => {
    if (i === 1) git('checkout', '-q', '-b', 'change');
    if (files) fs.cpSync(path.join(caseDir, files), pr, { recursive: true });
    for (const file of gone) fs.rmSync(path.join(pr, file));
    git('add', '-A');
    git('commit', '-q', '-m', message);
    return git('rev-parse', 'HEAD');
  });
  git('update-ref', 'refs/remotes/origin/main', shas[0]);

  const inputAt = (sha, comments) => {
    const files = git('diff', '--name-only', `${shas[0]}...${sha}`).split('\n');
    return {
      head_sha: sha, pr_head_sha: sha, failure: null, base_ref: 'main', bot_login: 'claude-reborn', public_repo: true, ...diffShape(`${shas[0]}...${sha}`, sha),
      changed_since: {}, check_result: 'success', review_md: '', codeowners: '* @owner\n', pr_body: spec.body, issue: spec.issue || null,
      changed_files: files.map((f) => ({ filename: f, patch: git('diff', `${shas[0]}...${sha}`, '--', f).replace(/^[\s\S]*?(?=^@@)/m, '') })),
      changed_files_total: files.length, comments, comments_total: comments.length,
    };
  };
  const cwd = process.cwd();
  process.chdir(pr);
  try {
    const comments = [];
    // The one private report, and its one comment.
    let reported;
    const who = { pr: 5, botLogin: 'claude-reborn' };
    const github = {
      openReports: async () => [],
      createReport: async () => ({ ghsa_id: 'GHSA-test-test-test' }),
      commentOnReport: async (id, body) => {
        reported = { author: { __typename: 'Bot', login: 'claude-reborn[bot]' }, body, lastEditedAt: null };
        return { id: 1 };
      },
      reportComment: async () => reported,
    };
    if (spec.round1) {
      const sha = shas[spec.round1.commits - 1];
      const round = { ...inputAt(sha, []), report: { ...spec.round1.report, range: `${shas[0]}...${sha}` }, new_threads: {}, private_report: spec.round1.private ? { pending: true } : null };
      const plan = runRound(round);
      if (plan.errors.length) throw new Error(`round1's report: ${plan.errors.join('; ')}`);
      if (plan.private_report) round.private_report = await send(github, plan.private_report, { ...who, headSha: sha, record: '' });
      comments.push({ id: 'IC_1', author: { __typename: 'Bot', login: 'claude-reborn' }, body: runRound(round).comment, createdAt: '2026-12-24T10:00:00Z', lastEditedAt: null });
    }
    const headSha = shas[shas.length - 1];
    const { rounds, errors } = pub.readRounds(comments, { botLogin: 'claude-reborn' });
    if (errors.length) throw new Error(errors.join('; '));
    writeReviewerFiles(dir, { headSha }, { rounds, input: inputAt(headSha, comments), details: await earlierDetails(rounds, who, github) });
  } finally {
    process.chdir(cwd);
  }
}

if (require.main === module) build(path.resolve(process.argv[2]), path.resolve(process.argv[3] || '.')).catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

module.exports = { build };
