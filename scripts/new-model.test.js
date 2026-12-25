'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { currentModel, main, newestOpus } = require('./new-model');

const sdk = (...ids) => `export type Other = 'claude-opus-99';\n/** Docs. */\nexport type Model =\n${ids.map((id) => `  | '${id}'\n`).join('')}  | (string & {});\n\nexport const x = 'claude-opus-98';\n`;
const action = (id) => `inputs:\n  bot_login:\n    default: x\n  model:\n    # why\n    description: The model\n    default: ${id}\n\nruns:\n`;
const ENV = { GITHUB_API_URL: 'https://api.test', GITHUB_REPOSITORY: 'o/r', GITHUB_TOKEN: 't' };

test('the newest Opus is found by version, not by place or text', () => {
  assert.equal(newestOpus(sdk('claude-opus-5-6', 'claude-sonnet-7', 'claude-opus-5-10', 'claude-opus-5')), 'claude-opus-5-10');
  assert.equal(newestOpus(sdk('claude-opus-6', 'claude-opus-5-10')), 'claude-opus-6');
  assert.equal(newestOpus(sdk('claude-opus-4-5-20251101', 'claude-opus-4-5')), 'claude-opus-4-5');
});

test('a list that moved or changed shape is an error, never "nothing new"', () => {
  for (const source of ['', 'export type Model = string;', sdk('claude-sonnet-7')]) assert.throws(() => newestOpus(source), /no Opus found/);
  assert.throws(() => currentModel('inputs:\n  model:\n    description: x\n'), /no Opus ID/);
  assert.throws(() => currentModel(action('opus')), /no Opus ID/);
});

test("the model is read from this repo's own action", () => {
  assert.match(currentModel(fs.readFileSync(path.join(__dirname, '..', 'ci', 'action.yml'), 'utf8')), /^claude-opus-\d/);
});

/** main() against a fake GitHub that has `issues`. */
async function run(ids, { current = 'claude-opus-5-6', issues = [], listStatus = 200, issuesStatus = 200 } = {}) {
  const calls = [];
  const reply = (status, body) => ({ ok: status < 300, status, text: async () => body, json: async () => body });
  const fetch = async (url, { method = 'GET', headers, body } = {}) => {
    calls.push(`${method} ${new URL(url).pathname}`);
    if (!url.startsWith(ENV.GITHUB_API_URL)) {
      assert.equal(headers, undefined, 'the token goes to GitHub only');
      return reply(listStatus, sdk(...ids));
    }
    assert.equal(headers.authorization, 'Bearer t');
    if (method === 'POST') {
      issues.push({ ...JSON.parse(body), html_url: `https://github.test/${issues.length + 1}` });
      return reply(201, issues.at(-1));
    }
    const query = new URL(url).searchParams;
    const page = Number(query.get('page'));
    // Only open issues unless asked for all, as GitHub does.
    const listed = issues.filter((i) => query.get('state') === 'all' || i.state !== 'closed');
    return reply(issuesStatus, listed.slice((page - 1) * 100, page * 100));
  };
  const said = await main(ENV, { fetch, action: action(current) }).catch((err) => `error: ${err.message}`);
  return { said, issues, posts: calls.filter((c) => c.startsWith('POST')).length, calls };
}

test('a newer Opus gets one issue, and only one', async () => {
  const first = await run(['claude-opus-6', 'claude-opus-5-6']);
  assert.equal(first.said, 'opened https://github.test/1');
  assert.equal(first.issues[0].title, 'ci: review with claude-opus-6');
  assert.match(first.issues[0].body, /`claude-opus-5-6`[\s\S]*`claude-opus-6`/);
  const again = await run(['claude-opus-6'], { issues: first.issues });
  assert.deepEqual([again.posts, again.said], [0, 'claude-opus-6 already has an issue: https://github.test/1']);
  // Closing it says no to this model: it is not opened again.
  const closed = first.issues.map((i) => ({ ...i, state: 'closed' }));
  assert.equal((await run(['claude-opus-6'], { issues: closed })).posts, 0);
  // Behind a first page of other issues too.
  const others = Array.from({ length: 100 }, (_, i) => ({ title: `other ${i}` }));
  assert.equal((await run(['claude-opus-6'], { issues: [...others, ...first.issues] })).posts, 0);
  // The next model is news again.
  assert.equal((await run(['claude-opus-6-1'], { issues: first.issues })).posts, 1);
});

test('nothing newer asks GitHub nothing; a failed read opens nothing', async () => {
  for (const ids of [['claude-opus-5-6'], ['claude-opus-5-5'], ['claude-opus-5-6', 'claude-sonnet-9']]) {
    const { said, calls } = await run(ids);
    assert.deepEqual([said, calls.length], ['nothing newer than claude-opus-5-6', 1]);
  }
  const noList = await run(['claude-opus-6'], { listStatus: 404 });
  assert.match(noList.said, /^error: .*failed: 404/);
  const noIssues = await run(['claude-opus-6'], { issuesStatus: 500 });
  assert.match(noIssues.said, /^error: .*failed: 500/);
  assert.deepEqual([noList.posts, noIssues.posts], [0, 0]);
});
