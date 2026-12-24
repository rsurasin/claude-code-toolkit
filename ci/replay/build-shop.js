#!/usr/bin/env node
'use strict';

/**
 * Builds the repo that every eval case with a `shop.json` works in: `shop/`, a
 * clone of `origin.git`, with `bin/gh` answering for GitHub (fake-gh.js, whose
 * state is `github.json`).
 *
 *   node build-shop.js <case folder> [<where to build it>]
 *
 * The case's `shop.json`:
 *   base         optional folder of the case, copied over ci/replay/shop/ for
 *                the first commit on `main`
 *   branches     optional: more branches of that commit, on origin too
 *   branch       the working branch, checked out at the end
 *   commits      its commits: [{ message, files }], `files` a folder of the case
 *   push         push the branch (an open PR does)
 *   uncommitted  optional folder of the case, left in the working tree
 *   notes        optional name of a task folder: the case's `notes/` goes to
 *                `.claude/dev/features/<name>/`, which git ignores
 *   pr           optional { title, body, merged }: the PR is open, and CI has
 *                reviewed each commit in turn. With `merged`, the user has
 *                squash-merged it since, and `shop/` hasn't fetched that
 *   next         optional { branch, commits }: a branch on top of `branch`,
 *                never pushed, and checked out at the end instead
 *   github       fake-gh.js's state
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { install } = require('./fake-gh');

/** GitHub's "Squash and merge" of PR #5, made in `origin` alone, so no clone knows of it. */
function squashMerge(origin, stateFile) {
  const git = (...args) => execFileSync('git', ['--git-dir', origin, '-c', 'user.name=Dev', '-c', 'user.email=dev@example.com', ...args], { encoding: 'utf8' }).trim();
  const s = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const head = git('rev-parse', s.pr.head);
  // The branch holds all of the base, so the merged tree is the branch's own.
  git('merge-base', '--is-ancestor', s.pr.base, head);
  const sha = git('commit-tree', `${head}^{tree}`, '-p', s.pr.base, '-m', `${s.pr.title} (#${s.pr.number})`);
  git('update-ref', `refs/heads/${s.pr.base}`, sha);
  s.pr.merged = { sha, head, at: '2026-12-24T12:00:00Z' };
  fs.writeFileSync(stateFile, `${JSON.stringify(s, null, 2)}\n`);
}

function build(caseDir, into) {
  const spec = JSON.parse(fs.readFileSync(path.join(caseDir, 'shop.json'), 'utf8'));
  const shop = path.join(into, 'shop');
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: shop, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const git = (...args) => run('git', ...args);
  const commit = (message, folder) => {
    if (folder) fs.cpSync(path.join(caseDir, folder), shop, { recursive: true });
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };
  fs.cpSync(path.join(__dirname, 'shop'), shop, { recursive: true });
  fs.renameSync(path.join(shop, 'gitignore'), path.join(shop, '.gitignore'));
  fs.mkdirSync(path.join(shop, '.github'));
  fs.copyFileSync(path.join(__dirname, '../../.github/pull_request_template.md'), path.join(shop, '.github/pull_request_template.md'));
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', path.join(into, 'origin.git')]);
  git('init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', 'Dev'], ['user.email', 'dev@example.com'], ['commit.gpgsign', 'false']]) git('config', k, v);
  git('remote', 'add', 'origin', path.join(into, 'origin.git'));
  commit('feat: cart', spec.base);
  git('push', '-q', '-u', 'origin', 'main');
  git('remote', 'set-head', 'origin', 'main');
  for (const b of spec.branches || []) {
    git('branch', b);
    git('push', '-q', '-u', 'origin', b);
  }

  const state = path.join(into, 'github.json');
  const bin = path.join(into, 'bin');
  fs.writeFileSync(state, JSON.stringify(spec.github));
  install(state, bin);
  if (!spec.branch) return;
  git('switch', '-q', '-c', spec.branch);
  if (spec.notes) fs.cpSync(path.join(caseDir, 'notes'), path.join(shop, '.claude/dev/features', spec.notes), { recursive: true });
  (spec.commits || []).forEach(({ message, files }, i) => {
    commit(message, files);
    if (!spec.push && !spec.pr) return;
    git('push', '-q', '-u', 'origin', spec.branch);
    if (!spec.pr) return;
    const gh = (...args) => run(path.join(bin, 'gh'), ...args);
    if (i === 0) gh('pr', 'create', '--title', spec.pr.title, '--body', spec.pr.body, '--base', 'main');
    // The first look starts CI, the second sees it done.
    gh('pr', 'checks', '5');
    gh('pr', 'checks', '5');
  });
  if (spec.pr && spec.pr.merged) squashMerge(path.join(into, 'origin.git'), state);
  if (spec.next) {
    git('switch', '-q', '-c', spec.next.branch);
    for (const { message, files } of spec.next.commits) commit(message, files);
  }
  if (spec.uncommitted) fs.cpSync(path.join(caseDir, spec.uncommitted), shop, { recursive: true });
}

if (require.main === module) build(path.resolve(process.argv[2]), path.resolve(process.argv[3] || '.'));

module.exports = { build };
