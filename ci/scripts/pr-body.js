#!/usr/bin/env node
'use strict';

/**
 * The `pr-body` job: the PR body holds no secret and no trace of the
 * author's working notes, and since round 1 it only grew, by dated entries
 * under `## Scope changes`. The body is the review's scope, so an edit above
 * them would change what the PR is judged against. Reads the body as it is
 * now, so a re-run after a fix passes.
 */

const fs = require('node:fs');
const { client } = require('./github');
const pub = require('./publish');
const { checkProse } = require('../../skills/pr-description/scripts/check-pr-body');

/** Everything wrong with the body. `rounds` are the trusted review rounds. */
function bodyErrors(body, { rounds, stateErrors = [] }) {
  // The hidden data is encoded, and the review shows it decoded.
  const { data, error } = pub.readAuthorData(body);
  const errors = checkProse([body, data.runtime_ran, data.one_way_reason].filter((t) => typeof t === 'string').join('\n'));
  if (error) errors.push(error);
  // A scope that can't be read isn't an unchanged one.
  if (stateErrors.length) return [...errors, "the review rounds can't be read, so the body can't be compared with round 1's: see the review job"];
  const snapshot = rounds.length ? rounds[0].scope : null;
  if (!snapshot) return errors;
  const { flags } = pub.scopeChanges({ ...snapshot, issue: null }, body, null);
  return [...errors, ...flags];
}

async function main(env = process.env) {
  try {
    const { pull_request: { number } } = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    const gh = client({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPOSITORY, api: env.GITHUB_API_URL });
    const [pull, comments] = await Promise.all([gh.pull(number), gh.comments(number)]);
    const { rounds, errors: stateErrors } = pub.readRounds(comments.nodes, { botLogin: env.BOT_LOGIN });
    const errors = bodyErrors(pull.body || '', { rounds, stateErrors });
    for (const e of errors) console.log(`::error::${e}`);
    if (!errors.length) console.log('the PR body passed');
    return errors.length ? 1 : 0;
  } catch (err) {
    console.log(`::error::the PR body could not be checked: ${String(err.message).split('\n')[0]}`);
    return 1;
  }
}

if (require.main === module) main().then((code) => { process.exitCode = code; });

module.exports = { bodyErrors, main };
