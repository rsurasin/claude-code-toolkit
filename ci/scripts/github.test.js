'use strict';

// The REST reads the PR loop uses, on what GitHub really answered.

const test = require('node:test');
const assert = require('node:assert');
const { client } = require('./github');
const real = require('../replay/checks-two-runs.json');

/** A client whose GitHub answers from `{ "<path>": body or (page) => body }`. */
const answering = (paths) => client({
  token: '', repo: 'acme/shop', fetch: async (url) => {
    const { pathname, searchParams } = new URL(url);
    const answer = paths[pathname.replace('/repos/acme/shop', '')];
    return { ok: true, status: 200, json: async () => (typeof answer === 'function' ? answer(Number(searchParams.get('page'))) : answer) };
  },
});
const checks = (sha, over) => answering({ [`/commits/${sha}/check-runs`]: { check_runs: [] }, '/actions/runs': { workflow_runs: [] }, [`/commits/${sha}/status`]: { statuses: [] }, ...over }).checks(sha);

test('checks: of a commit CI ran on twice, only the newer run counts', async () => {
  const path = `/commits/${real.sha}/check-runs`;
  const got = await checks(real.sha, { [path]: { check_runs: real.check_runs }, '/actions/runs': { workflow_runs: real.workflow_runs } });
  // As `gh pr checks` lists them.
  assert.deepStrictEqual(got.map((c) => [c.name, c.workflow, c.bucket, c.link.match(/runs\/(\d+)/)[1]]).sort(), [
    ['check', 'CI', 'cancel', '51492108059'], ['pr-body', 'CI', 'cancel', '51492108059'], ['review', 'CI', 'fail', '51492108059'],
  ]);
});

test('checks: a push and a pull_request run both count, one not started is the newest, and a status is a check', async () => {
  const run = (id, suite, over) => ({ id, name: 'check', status: 'completed', conclusion: 'success', started_at: `2026-12-24T10:0${id}:00Z`, html_url: `l${id}`, check_suite: { id: suite }, ...over });
  const got = await checks('a', {
    '/commits/a/check-runs': { check_runs: [run(4, 3, { status: 'queued', conclusion: null, started_at: null }), run(3, 2), run(2, 1, { conclusion: 'failure' }), run(1, 9, { name: 'lint', conclusion: 'neutral' })] },
    '/actions/runs': { workflow_runs: [{ check_suite_id: 1, name: 'CI', event: 'push' }, { check_suite_id: 2, name: 'CI', event: 'pull_request' }, { check_suite_id: 3, name: 'CI', event: 'pull_request' }] },
    '/commits/a/status': { statuses: [{ context: 'deploy', state: 'error', target_url: null }] },
  });
  assert.deepStrictEqual(got.map((c) => [c.name, c.bucket, c.link]), [['lint', 'skipping', 'l1'], ['check', 'fail', 'l2'], ['check', 'pending', 'l4'], ['deploy', 'fail', '']]);
});

test('issueComments: every page, and an edit shows', async () => {
  const said = (n) => ({ node_id: `IC_${n}`, html_url: `u${n}`, user: { login: 'claude-reborn[bot]', type: 'Bot' }, body: 'b', created_at: '2026-12-24T10:00:00Z', updated_at: n === 101 ? '2026-12-24T11:00:00Z' : '2026-12-24T10:00:00Z' });
  const all = await answering({ '/issues/5/comments': (page) => (page === 1 ? Array.from({ length: 100 }, (_, i) => said(i + 1)) : [said(101)]) }).issueComments(5);
  assert.strictEqual(all.length, 101);
  assert.deepStrictEqual([all[0].id, all[0].url, all[0].author, all[0].lastEditedAt, all[100].lastEditedAt], ['IC_1', 'u1', { __typename: 'Bot', login: 'claude-reborn[bot]' }, null, '2026-12-24T11:00:00Z']);
});
