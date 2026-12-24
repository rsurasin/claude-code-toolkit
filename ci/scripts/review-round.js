#!/usr/bin/env node
'use strict';

/**
 * One review round, from everything the workflow fetched to everything it
 * posts: the one entry point to risk.js and publish.js. The workflow gathers
 * the input as one JSON object, runs this, and posts the result; no network
 * here.
 *
 *   review-round.js --input <file> --out <file>
 *
 * The input is checked once, whole: a key that is missing, unknown or the
 * wrong shape stops the round, so a lookup that failed never reads as
 * "nothing to see". Text from the author, commenters and the reviewer is
 * cleaned on the way in (untrusted.js).
 *
 * The report must already have passed `review-report.js check --base`. This
 * repeats only part of it: the fields, and an existing finding against the
 * lines each `patch` adds. It can't check a `fix_commit`, or a file GitHub
 * sends no patch for.
 *
 * It runs twice a round, since a thread's ID exists only after its inline
 * comment is posted: once with `new_threads: {}` to learn which inline
 * comments to post, then with the threads they opened, for the summary. The
 * second run takes the first's input, `pr_head_sha` included: reading it
 * again could make the run stale after its threads are open, and the next
 * round would open them a second time.
 *
 * With `report: null` it grades the last round again, for an edited PR body
 * or a code owner's command: no model call, and nothing to post when the
 * result is the same (`unchanged`).
 *
 * Exit codes: 0 when the status is `clean`, 1 for any other status and for a
 * stale run, 2 when the input is wrong (nothing is written then). A
 * workflow that ignores the result still doesn't pass a blocked PR.
 */

const fs = require('node:fs');
const path = require('node:path');

const { validateReport, checkExistingOnChangedLines, repoRootOf, SCHEMA_V2 } = require('../../skills/pr-description/scripts/review-report');
const risk = require('./risk');
const pub = require('./publish');
const { cleanText } = require('./untrusted');

const REPORT_TEXT = ['what', 'failure', 'impact', 'consequence', 'blast_radius', 'trigger', 'fix', 'disputed', 'call_reason'];
const GAP_LIMIT = 500;
const RAN_LIMIT = 300;
// The `check` job's result (`needs.check.result`), as the rubric names it.
const CHECK_RESULTS = { success: 'PASS', failure: 'FAIL', cancelled: 'NOT RUN', skipped: 'NOT RUN' };
const FAILURES = ['guard-failed', 'review-failed'];

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string';
const isName = (v) => isText(v) && v.trim() !== '';
const isBool = (v) => typeof v === 'boolean';
const isCount = (v) => Number.isInteger(v) && v >= 0;
const isSha = (v) => isText(v) && /^[0-9a-f]{40}$/i.test(v);
const listOf = (ok) => (v) => Array.isArray(v) && v.every(ok);
const isFile = (v) => isObject(v) && isName(v.filename) && ['patch', 'previous_filename'].every((k) => v[k] === undefined || isText(v[k]));
const isComment = (v) =>
  isObject(v) && isName(v.id) && isText(v.body) && isName(v.createdAt) &&
  (v.author === null || (isObject(v.author) && isName(v.author.login) && isName(v.author.__typename))) &&
  (v.lastEditedAt === null || isName(v.lastEditedAt));

/** Every input key: what it must be, in the words its error uses. */
const INPUT = {
  head_sha: [isSha, 'the full SHA of the commit this run reviewed'],
  pr_head_sha: [isSha, "the full SHA of the PR's head commit now"],
  failure: [(v) => v === null || (isObject(v) && FAILURES.includes(v.status) && isName(v.reason)), `null, or { status, reason } with status ${FAILURES.join(' or ')} when the review didn't run`],
  base_ref: [isName, "the PR's base branch"],
  bot_login: [isName, "the review App's login"],
  public_repo: [isBool, "true or false (the repo's visibility)"],
  docs_only: [isBool, "true or false (ship-context.js diff-info's gate_scope is docs-only)"],
  only_workflows: [isBool, 'true or false (the diff changes workflow files and otherwise only docs)'],
  changed_since: [(v) => isObject(v) && Object.values(v).every((p) => p === null || listOf(isName)(p)), "the paths changed since each earlier round's commit, { SHA: [paths], or null when git no longer has it }"],
  check_result: [(v) => isText(v) && Object.hasOwn(CHECK_RESULTS, v), `the check job's result: ${Object.keys(CHECK_RESULTS).join(', ')}`],
  review_md: [isText, "REVIEW.md from the base branch ('' when it has none)"],
  codeowners: [isText, "CODEOWNERS from the base branch ('' when it has none)"],
  pr_body: [isText, "the PR body ('' when it is empty)"],
  issue: [(v) => v === null || (isObject(v) && isCount(v.number) && isText(v.title) && (v.body === null || isText(v.body))), 'the linked issue as { number, title, body } (body null when it has none), or null when none is linked'],
  changed_files: [listOf(isFile), 'the pull request files API\'s list of { filename, previous_filename, patch }'],
  changed_files_total: [isCount, "the PR's changed_files count"],
  comments: [listOf(isComment), "the PR's comments from GraphQL as { id, author: { __typename, login } | null, body, createdAt, lastEditedAt }"],
  comments_total: [isCount, "the PR's comment count (GraphQL totalCount)"],
  report: [(v) => v === null || isObject(v), "the reviewer's report, or null to grade the last round again (publish.js needsReview)"],
  new_threads: [(v) => isObject(v) && Object.values(v).every(isName), 'the threads this round\'s inline comments opened, { finding ID: thread ID } ({} before they are posted)'],
};
// All a run that never reviewed can know.
const FAILURE_KEYS = ['head_sha', 'pr_head_sha', 'failure'];

const shown = (v) => {
  if (v === undefined) return 'nothing';
  if (Array.isArray(v)) return `a list of ${v.length}`;
  return isObject(v) ? `an object with ${Object.keys(v).join(', ') || 'no keys'}` : JSON.stringify(v).slice(0, 80);
};

/** What is wrong with the input, all of it at once. */
function inputErrors(input) {
  if (!isObject(input)) return ['the input must be a JSON object'];
  const errors = Object.keys(input).filter((k) => !Object.hasOwn(INPUT, k)).map((k) => `unknown input "${k}"`);
  const keys = isObject(input.failure) ? FAILURE_KEYS : Object.keys(INPUT);
  for (const key of keys) {
    const [ok, what] = INPUT[key];
    if (!ok(input[key])) errors.push(`"${key}" must be ${what}, got ${shown(input[key])}`);
  }
  // A list cut short by paging would lose rounds, overrides or changed paths.
  for (const key of ['comments', 'changed_files']) {
    const total = input[`${key}_total`];
    if (keys.includes(key) && Array.isArray(input[key]) && isCount(total) && input[key].length !== total) {
      errors.push(`"${key}" has ${input[key].length} entries, but the PR has ${total}: fetch every page`);
    }
  }
  return errors;
}

/** A round that can't be graded: no state, so the next run is this round again. */
function failedRound(input, status, reasons, details = []) {
  const comment = [
    '## Claude review — failed',
    '',
    `**Status:** \`${status}\` · **Commit:** \`${input.head_sha.slice(0, 7)}\``,
    '',
    ...reasons.map((r) => `- ${cleanText(r)}`),
  ].join('\n');
  return { stale: false, status, round: null, fix_rounds: null, risk: null, one_way_door: null, comment, inline: [], resolve_threads: [], errors: details };
}

/**
 * Runtime verification: `{ result, claims, why }`. A workflow change needs a
 * code owner's `/verified`, since it runs for real only once the PR is
 * open; any other change of behavior needs the author's PASS, with what ran.
 * Both are claims, so the summary shows who made them.
 */
function runtimeOf({ author, docsOnly, onlyWorkflows, workflowsChanged, verified }) {
  const claims = [];
  const missing = [];
  if (!docsOnly && !onlyWorkflows) {
    const ran = cleanText(author.runtime_ran, RAN_LIMIT);
    if (author.runtime_verification !== 'PASS') missing.push('the PR body records no passing run');
    else if (!ran) missing.push("the PR body says PASS but not what ran");
    else claims.push(`the author says: ${ran}`);
  }
  if (workflowsChanged) {
    if (verified) claims.push(`@${verified.author} confirmed the workflow change: ${verified.ran}`);
    else missing.push('a workflow changed, and no code owner has confirmed a real run with `/verified <what ran>`');
  }
  if (missing.length) return { result: 'NOT RUN', claims, why: missing.join('; ') };
  return { result: claims.length ? 'PASS' : 'N/A', claims, why: '' };
}

/**
 * The last round as a report, to grade again without the model. Its findings
 * stay open through applyFirstGrades, and its text is in its own comment.
 */
function lastReport(last) {
  const n = last.reviewer_gaps || 0;
  return {
    findings: [],
    gaps: n ? [`${n} noted by the reviewer in round ${last.reviewed_in}`] : [],
    one_way_door: (last.door || []).some((k) => k.startsWith('reviewer')),
    one_way_reason: `the reviewer's call in round ${last.reviewed_in}`,
  };
}

function runRound(input, { repoRoot } = {}) {
  const wrong = inputErrors(input);
  if (wrong.length) throw new Error(`the review round's input is wrong:\n${wrong.map((e) => `- ${e}`).join('\n')}`);
  if (pub.isStale(input.head_sha, input.pr_head_sha)) {
    return { stale: true, status: null, round: null, fix_rounds: null, risk: null, one_way_door: null, comment: null, inline: [], resolve_threads: [], errors: [] };
  }
  if (input.failure) return failedRound(input, input.failure.status, [input.failure.reason]);

  const publicRepo = input.public_repo;
  const issue = input.issue && { ...input.issue, body: input.issue.body || '' };
  const comments = [...input.comments].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const { rounds, errors: stateErrors, ignored: markers } = pub.readRounds(comments, { botLogin: input.bot_login });
  if (rounds.length && !rounds[0].scope) stateErrors.push('round 1 has no scope snapshot');
  if (stateErrors.length) return failedRound(input, 'review-failed', stateErrors, stateErrors);

  const last = rounds[rounds.length - 1];
  const regrade = input.report === null;
  if (regrade && (!last || pub.isStale(last.head_sha, input.head_sha))) {
    return failedRound(input, 'review-failed', ['there is no review of this commit to grade again']);
  }
  const { report, errors: reportErrors } = regrade ? { report: lastReport(last), errors: [] } : validateReport(input.report, { repoRoot });
  if (!regrade && input.report.schema !== SCHEMA_V2) reportErrors.unshift(`"schema" must be "${SCHEMA_V2}"`);
  const added = pub.diffLines(input.changed_files, { addedOnly: true });
  if (report && !regrade) {
    const ranges = new Map([...added].map(([file, lines]) => [file, [...lines].map((n) => [n, n])]));
    reportErrors.push(...checkExistingOnChangedLines(report, ranges));
    reportErrors.push(...report.findings.filter((f) => f.evidence === 'reproduced').map((f) => `${f.id}: "evidence" can't be reproduced, since this review runs no code: use traced or inferred`));
    reportErrors.push(...pub.reusedIds(rounds, report.findings).map((id) => `${id} was resolved in an earlier round: a new finding takes the next unused ID`));
  }
  if (reportErrors.length) {
    // The errors quote the report, which may describe a security finding.
    const n = reportErrors.length;
    return failedRound(input, 'review-failed', [`the reviewer's report failed ${n} check${n === 1 ? '' : 's'}`], reportErrors);
  }

  const { round, kind, fix_rounds: fixRounds } = pub.nextRound(rounds, input.head_sha);
  const reported = report.findings.map((f) => ({
    ...f,
    ...Object.fromEntries(REPORT_TEXT.filter((k) => typeof f[k] === 'string').map((k) => [k, cleanText(f[k])])),
  }));
  // Worst first, so a section that runs out of room drops the least.
  const findings = pub.applyFirstGrades(rounds, reported, regrade ? `details in round ${last.reviewed_in}` : undefined).sort((a, b) => risk.RANK[b.severity] - risk.RANK[a.severity]);

  const overrides = risk.parseOverrides(comments, risk.parseCodeowners(input.codeowners));
  const snapshot = round === 1 ? pub.snapshotScope({ body: input.pr_body, issue }) : null;
  const scope = round === 1 ? null : pub.scopeChanges(rounds[0].scope, input.pr_body, issue);
  const author = pub.readAuthorData(input.pr_body);
  // Only a code owner takes a one-way door back, not an edit to the PR body.
  if (author.data.one_way_door !== true && rounds.some((r) => (r.door || []).some((k) => k.startsWith('author')))) {
    author.data = { ...author.data, one_way_door: true, one_way_reason: 'claimed in an earlier round, and no longer in the PR body' };
  }
  // A file moved out of a one-way-door path changed that path too.
  const changedPaths = [...new Set(input.changed_files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean)))];

  // The reviewer's free text outside the findings may describe one whose
  // details are withheld, so it is withheld along with them.
  const withheld = findings.some((f) => pub.isWithheld(f, { publicRepo }));
  const reviewer = withheld && report.one_way_door ? { ...report, one_way_reason: 'reason withheld with a security finding' } : report;
  const reviewerGaps = withheld && report.gaps.length && !regrade
    ? [`${report.gaps.length} noted by the reviewer, withheld with a security finding`]
    : report.gaps.map((g) => cleanText(g, GAP_LIMIT));

  const door = { changedPaths, reviewMd: input.review_md, reviewer, author: author.data, headSha: input.head_sha };
  const { accepts: accepted, twoWay, ignored } = risk.bindOverrides(overrides, rounds, { findings, doorKeys: risk.oneWayDoor(door).keys });
  const oneWay = risk.oneWayDoor({ ...door, twoWay });
  const workflowsChanged = changedPaths.some(risk.isWorkflowPath);
  const confirmed = risk.bindVerified(overrides.verified, rounds, { headSha: input.head_sha, changedSince: input.changed_since, workflowsChanged });
  const runtime = runtimeOf({
    author: author.data, docsOnly: input.docs_only, onlyWorkflows: input.only_workflows, workflowsChanged, verified: confirmed.verified,
  });
  const graded = risk.computeRisk({
    findings,
    accepted: accepted.keys(),
    tests: CHECK_RESULTS[input.check_result],
    runtime: runtime.result,
    runtimeWhy: runtime.why,
    behaviorChanged: !input.docs_only,
    oneWay,
  });
  const status = pub.statusOf({ findings, accepted: accepted.keys() });
  const mustSee = [...graded.gaps, ...(author.error ? [author.error] : [])];
  const threads = Object.assign({}, ...rounds.map((r) => r.threads), input.new_threads);
  const needs = pub.needsHumanReview({
    findings, accepted, oneWay, gaps: mustSee, changedPaths, scope, ignored: [...overrides.ignored, ...ignored, ...confirmed.ignored, ...markers], fixRounds, publicRepo,
  });
  // A command newer than the last round gets one that shows it, whatever the
  // grade: until then, no re-run would ask for a fresh review.
  const answered = !risk.commandTimes(overrides).some((at) => last && at > last.created_at);
  const unchanged = regrade && answered && last.status === status && last.risk === graded.label && last.needs_sha256 === pub.sha256(JSON.stringify(needs));
  const summary = pub.renderSummary({
    round, headSha: input.head_sha, status, risk: graded, oneWay, findings, needs, accepted, publicRepo, threads, scope: snapshot, runtime,
    baseRef: input.base_ref, reviewedIn: regrade ? last.reviewed_in : round, reviewerGaps: regrade ? last.reviewer_gaps : report.gaps.length,
    gaps: [...mustSee, ...reviewerGaps],
  });
  const known = new Set(rounds.flatMap((r) => r.findings.map((f) => f.id)));
  const open = findings.filter((f) => f.status !== 'resolved');
  return {
    stale: false,
    unchanged,
    status,
    round,
    kind,
    fix_rounds: fixRounds,
    risk: { level: graded.level, label: graded.label, reasons: graded.reasons },
    one_way_door: oneWay.one_way,
    comment: unchanged ? null : summary.text,
    inline: regrade ? [] : pub.planInline(findings, pub.diffLines(input.changed_files), threads, { publicRepo }).inline,
    resolve_threads: pub.threadsToResolve(threads, findings, rounds),
    // What the overview comment says about this round (overview.js).
    overview: {
      findings: open.filter((f) => !known.has(f.id)).map((f) => ({ id: f.id, line: pub.overviewLine(f, { publicRepo }) })),
      resolved: findings.filter((f) => f.status === 'resolved').map((f) => f.id),
      still_open: open.filter((f) => known.has(f.id)).map((f) => f.id),
      needs,
    },
    errors: [],
  };
}

function main(argv) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const file = arg('--input');
  const out = arg('--out');
  if (!file || !out) {
    console.error('Usage: review-round.js --input <file> --out <file>');
    return 2;
  }
  let result;
  try {
    let repoRoot;
    try {
      repoRoot = repoRootOf(process.cwd());
    } catch {
      // not in a checkout: the report's paths must be repo-relative already
    }
    const text = fs.readFileSync(file, 'utf8');
    let input;
    try {
      input = JSON.parse(text);
    } catch {
      // Node's own message quotes the text, and a public repo's job log is public.
      throw new Error(`${file} is not valid JSON`);
    }
    result = runRound(input, { repoRoot });
    fs.writeFileSync(path.resolve(out), `${JSON.stringify(result, null, 2)}\n`);
  } catch (err) {
    console.error(err.message);
    return 2;
  }
  // Only what the PR shows anyway: a public repo's job log is public.
  console.log(result.stale ? 'stale: the PR has a newer head commit, so nothing is posted' : `${result.status}${result.round ? ` · round ${result.round} · risk ${result.risk.label}` : ''}${result.unchanged ? ' · unchanged since the last round, so nothing is posted' : ''}`);
  return result.status === 'clean' ? 0 : 1;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { INPUT, FAILURE_KEYS, inputErrors, runRound, main };
