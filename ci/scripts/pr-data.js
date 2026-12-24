#!/usr/bin/env node
'use strict';

/**
 * Records in a PR body what the CI review can't see for itself: the result of
 * the repo's verify skill with what ran, and the author's one-way-door call.
 * It goes in a hidden comment that publish.js reads, and that
 * counts as no edit to the PR's scope, so it can be updated after every fix.
 *
 *   gh pr view <N> --json body -q .body > <file>    (an open PR)
 *   node pr-data.js --body-file <file> --runtime PASS --ran "<what ran>"
 *   gh pr edit <N> --body-file <file>
 *
 * Only what is passed changes; the rest of the data stays.
 */

const fs = require('node:fs');
const { readAuthorData, writeAuthorData } = require('./publish');

const RESULTS = ['PASS', 'NOT RUN'];
const USAGE = `Usage: pr-data.js --body-file <file> [--runtime ${RESULTS.map((r) => (r.includes(' ') ? `"${r}"` : r)).join('|')} --ran "<what ran, or why it didn't>"] [--one-way "<reason>"]`;

function main(argv) {
  const flags = { '--body-file': null, '--runtime': null, '--ran': null, '--one-way': null };
  try {
    for (let i = 0; i < argv.length; i += 2) {
      if (!Object.hasOwn(flags, argv[i])) throw new Error(`unknown argument ${argv[i]}`);
      if (!argv[i + 1] || !argv[i + 1].trim() || argv[i + 1].startsWith('--')) throw new Error(`${argv[i]} needs a value`);
      flags[argv[i]] = argv[i + 1].trim();
    }
    const { '--body-file': file, '--runtime': runtime, '--ran': ran, '--one-way': oneWay } = flags;
    if (!file) throw new Error('--body-file is required');
    if (!runtime && !oneWay) throw new Error('nothing to record');
    if (runtime && !RESULTS.includes(runtime)) throw new Error(`--runtime must be ${RESULTS.join(' or ')}`);
    if (!runtime !== !ran) throw new Error('--runtime and --ran go together: a result says what ran');
    const body = fs.readFileSync(file, 'utf8');
    const { data, error } = readAuthorData(body);
    if (error) throw new Error(`${error}: remove the hidden comment and record everything again`);
    const next = {
      ...data,
      ...(runtime ? { runtime_verification: runtime, runtime_ran: ran } : {}),
      ...(oneWay ? { one_way_door: true, one_way_reason: oneWay } : {}),
    };
    fs.writeFileSync(file, writeAuthorData(body, next));
    console.log(`recorded: ${JSON.stringify(next)}`);
    return 0;
  } catch (err) {
    console.error(`Error: ${err.message}\n${USAGE}`);
    return 2;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { main };
