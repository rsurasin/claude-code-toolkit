#!/usr/bin/env node
'use strict';

/**
 * Opens an issue when Anthropic lists a newer Opus than the one CI reviews
 * with (ci/action.yml). Dependabot can't: it tracks versions of packages and
 * actions, not a model ID. The list is the public TypeScript SDK's `Model`
 * type, so this needs no API key. An issue and not a PR: GitHub starts no
 * checks on its own for a PR opened with a workflow's own token.
 */

const fs = require('node:fs');
const path = require('node:path');

const LIST = 'https://raw.githubusercontent.com/anthropics/anthropic-sdk-typescript/main/src/resources/messages/messages.ts';
const ACTION = path.join(__dirname, '..', 'ci', 'action.yml');

/** [5, 6] for claude-opus-5-6; null for another model, or an ID with a date. */
function opusVersion(id) {
  const m = id.match(/^claude-opus-(\d{1,2})(?:-(\d{1,2}))?$/);
  return m && [Number(m[1]), Number(m[2] || 0)];
}

const compare = (a, b) => a[0] - b[0] || a[1] - b[1];

/** The newest Opus in the SDK's source. */
function newestOpus(source) {
  const type = source.match(/^export type Model =([^;]*)/m);
  const ids = type ? [...type[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).filter(opusVersion) : [];
  // The list moved or changed shape: never read that as "nothing new".
  if (!ids.length) throw new Error(`no Opus found in ${LIST}`);
  return ids.sort((a, b) => compare(opusVersion(a), opusVersion(b))).pop();
}

/** The model CI reviews with: the default of the action's `model` input. */
function currentModel(action) {
  const [, id] = action.match(/^ {2}model:\n(?: {4}.*\n)*? {4}default: (\S+)$/m) || [];
  if (!id || !opusVersion(id)) throw new Error("no Opus ID in ci/action.yml's model input");
  return id;
}

function issueFor(current, newest) {
  return {
    title: `ci: review with ${newest}`,
    body: [
      `CI reviews pull requests with \`${current}\`. Anthropic's SDK now lists \`${newest}\`.`,
      '',
      `- [ ] It works with the Claude subscription CI uses: \`claude -p --model ${newest} "hi"\``,
      `- [ ] The reviewer's eval cases pass on it: \`claude plugin eval . --model ${newest} --case 'ci-reviewer-*' --runs 1 --ablation none --no-publish --scaffold --allow-tools Write\` (setup: \`evals/README.md\`)`,
      "- [ ] A PR changes `model` in `ci/action.yml`. That PR's own review already runs on the new model",
      '',
      'Repos that use the review get it when they move their toolkit pin. To stay on the current model, close this issue as not planned: it is not opened again for the same model.',
    ].join('\n'),
  };
}

async function main(env = process.env, { fetch = globalThis.fetch, action = fs.readFileSync(ACTION, 'utf8') } = {}) {
  const call = async (url, init) => {
    const res = await fetch(url, init);
    if (!res.ok) throw new Error(`${new URL(url).pathname} failed: ${res.status}`);
    return res;
  };
  const current = currentModel(action);
  const newest = newestOpus(await (await call(LIST)).text());
  if (compare(opusVersion(newest), opusVersion(current)) <= 0) return `nothing newer than ${current}`;

  const issue = issueFor(current, newest);
  const issues = `${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}/issues`;
  const headers = { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json' };
  // Closed ones count too: closing it is how a person says no to this model.
  for (let page = 1; ; page++) {
    const got = await (await call(`${issues}?state=all&creator=${encodeURIComponent('github-actions[bot]')}&per_page=100&page=${page}`, { headers })).json();
    const same = got.find((i) => i.title === issue.title);
    if (same) return `${newest} already has an issue: ${same.html_url}`;
    if (got.length < 100) break;
  }
  const opened = await (await call(issues, { method: 'POST', headers, body: JSON.stringify(issue) })).json();
  return `opened ${opened.html_url}`;
}

if (require.main === module) {
  main().then(console.log, (err) => {
    console.log(`::error::the model check failed: ${err.message}`);
    process.exitCode = 1;
  });
}

module.exports = { currentModel, main, newestOpus };
