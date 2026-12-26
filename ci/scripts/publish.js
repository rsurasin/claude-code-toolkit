'use strict';

/**
 * What the CI review job posts, as pure functions over GitHub API data: no
 * network here, the workflow fetches and posts.
 *
 * Each review round posts one new summary comment (append-only) holding
 * the round's state as hidden JSON: the round number, the head commit, each
 * finding's ID and grade (so a first grade holds), the finding → thread
 * map, and on round 1 a snapshot of the scope. Only comments by the review
 * App, never edited, with contiguous rounds, count; any other round
 * comment by the App fails closed, and a marker in anyone else's comment
 * is ignored and listed. Details of a security finding never go in that
 * JSON, and on a public repo (or for an existing finding anywhere) not in
 * the comment.
 */

const crypto = require('node:crypto');
const { RANK } = require('./risk');
const { normalizeLogin, loginOf, distrust, cleanText, codeSpan } = require('./untrusted');

const MARKER = 'agentic-loop-toolkit:review-round';
const PR_BODY_MARKER = 'agentic-loop-toolkit:pr-body';
const COMMENT_LIMIT = 65536;
const SCOPE_TEXT_LIMIT = 500;
/**
 * How the summary's sections share the comment when they don't all fit. A
 * section that needs less than its share leaves the rest to the others. The
 * one-way-door list also has a ceiling, whether or not all of it would fit:
 * the first lines and a count say enough.
 */
const SECTION_SHARES = { door: 0.03, needs: 0.2, gaps: 0.07, unresolved: 0.4, low: 0.15, existing: 0.1, resolved: 0.05 };
const SECTION_MAX = { door: 2000 };
const SECTION_ORDER = ['door', 'needs', 'unresolved', 'low', 'existing', 'resolved', 'gaps'];
const LEFT_OUT = 'reported in an earlier round and not reported again';
const STATUSES = ['clean', 'blocked', 'review-failed', 'guard-failed'];
const HARNESS_RE = /^(?:AGENTS\.md|CLAUDE\.md|REVIEW\.md|\.agents\/|\.claude\/|\.github\/|ci\/)|(?:^|\/)(?:AGENTS|CLAUDE)\.md$/;
// The harness files always named, in this order; the rest are counted by folder.
const HARNESS_NAMED = [/^REVIEW\.md$/, /(?:^|\/)(?:AGENTS|CLAUDE)\.md$/, /^\.github\/workflows\//];
const HARNESS_FOLDERS = ['.github/', 'ci/', '.agents/', '.claude/'];
const HARNESS_NAMES_MAX = 10;
const SCOPE_HEADING_RE = /^##\s+Scope changes\s*$/im;
const SCOPE_ENTRY_RE = /^(?:[-*]\s+|#{3,6}\s+)(\d{4}-\d{2}-\d{2})\b[:\s—–-]*(.*)$/;

const sha256 = (text) => crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');

function encodeState(state) {
  return `<!-- ${MARKER} ${Buffer.from(JSON.stringify(state), 'utf8').toString('base64')} -->`;
}

/**
 * The state in a comment body: `null` without the marker, `{ error }` if it
 * can't be read. renderSummary writes the real marker last, so only the
 * last marker counts: one in quoted text above it never does.
 */
function decodeState(body) {
  const all = [...String(body || '').matchAll(new RegExp(`<!-- ${MARKER} ([A-Za-z0-9+/=]+) -->`, 'g'))];
  const m = all.length ? all[all.length - 1] : null;
  if (!m) return String(body || '').includes(`<!-- ${MARKER}`) ? { error: 'the marker is malformed' } : null;
  try {
    return JSON.parse(Buffer.from(m[1], 'base64').toString('utf8'));
  } catch (err) {
    return { error: `the hidden JSON does not parse (${err.message})` };
  }
}

/**
 * The trusted earlier rounds, from the PR's comments (oldest first):
 * `{ rounds, errors, ignored }`. The comment rule in untrusted.js decides
 * whose comment counts. A round comment by the review App that was edited
 * (or doesn't say), can't be read, or breaks the round sequence is an
 * error, and the caller fails closed. A comment by anyone else that
 * carries the marker (a human quoting a round) is never trusted as state,
 * so it is only listed in `ignored`: failing on it would let any commenter
 * block the review.
 */
function readRounds(comments, { botLogin } = {}) {
  const bot = normalizeLogin(botLogin);
  if (!bot) throw new Error('readRounds needs the review App\'s login');
  const errors = [];
  const rounds = [];
  const ignored = [];
  const sorted = [...comments].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  for (const c of sorted) {
    // A round's marker starts its own line. The App also posts session
    // records, which can quote a marker the reviewer searched for.
    if (!String(c.body || '').split('\n').some((l) => l.startsWith(`<!-- ${MARKER}`))) continue;
    const id = c.id || '?';
    const untrusted = distrust(c, { type: 'Bot', logins: new Set([bot]) });
    if (untrusted === 'author') {
      ignored.push({ author: loginOf(c) || 'an unknown author', command: 'a review-round marker', why: `only ${bot}'s round comments carry review state` });
      continue;
    }
    if (untrusted === 'edited') {
      errors.push(c.lastEditedAt === undefined
        ? `review round comment ${id} doesn't say whether it was edited: fetch comments through GraphQL with lastEditedAt`
        : `review round comment ${id} was edited at ${c.lastEditedAt}, so its state can't be trusted`);
      continue;
    }
    const state = decodeState(c.body);
    if (!state || state.error) {
      errors.push(`review round comment ${id}: ${state ? state.error : 'no state'}`);
      continue;
    }
    if (typeof state.head_sha !== 'string' || !/^[0-9a-f]{7,40}$/i.test(state.head_sha)) {
      errors.push(`review round comment ${id} has no head commit`);
      continue;
    }
    rounds.push({ ...state, findings: state.findings || [], comment_id: id, created_at: c.createdAt });
  }
  rounds.forEach((r, i) => {
    if (r.round !== i + 1) errors.push(`review rounds are not contiguous: comment ${r.comment_id} is round ${r.round}, expected ${i + 1}`);
  });
  return { rounds, errors, ignored };
}

/** True when the run reviews a commit that is no longer the PR's head: post nothing. */
function isStale(runHeadSha, prHeadSha) {
  return String(runHeadSha || '').toLowerCase() !== String(prHeadSha || '').toLowerCase();
}

/**
 * The round this run posts. `fix_rounds` counts the head commits reviewed
 * after the first, not the runs: re-running a review (to pick up an
 * `/accept`, or after an edit to the PR body) fixes nothing. It is recorded
 * for the human, never a reason to fail.
 */
function nextRound(rounds, headSha) {
  const round = rounds.length + 1;
  const commits = new Set([...rounds.map((r) => r.head_sha), headSha].map((s) => s.toLowerCase()));
  return { round, kind: round === 1 ? 'review' : 're-review', fix_rounds: commits.size - 1 };
}

/**
 * A first grade holds: a finding keeps the highest severity any round gave
 * it, is never re-tagged existing after being introduced, and keeps its
 * security and serious-performance-regression marks. A finding an
 * earlier round reported open that this report leaves out stays open,
 * marked `not_re_reported` and described by `leftOut`, until a round
 * reports it resolved.
 */
function applyFirstGrades(rounds, findings, leftOut = LEFT_OUT) {
  const first = new Map();
  for (const r of rounds) {
    for (const f of r.findings || []) {
      const prev = first.get(f.id) || { severity: f.severity, introduced: false, security: false, perf_regression: false };
      if (RANK[f.severity] > RANK[prev.severity]) prev.severity = f.severity;
      prev.introduced = prev.introduced || f.status === 'introduced';
      prev.security = prev.security || !!f.security;
      prev.perf_regression = prev.perf_regression || !!f.perf_regression;
      prev.status = f.status;
      prev.disputed = !!f.disputed;
      prev.call = f.call || prev.call || null;
      prev.file = f.file || prev.file || null;
      prev.line = f.line || prev.line || null;
      first.set(f.id, prev);
    }
  }
  const out = [];
  const seen = new Set();
  for (const f of findings) {
    seen.add(f.id);
    const prev = first.get(f.id);
    const g = { ...f };
    if (prev) {
      if (RANK[prev.severity] > RANK[g.severity]) {
        g.severity_reported = g.severity;
        g.severity = prev.severity;
      }
      if (prev.introduced && g.status === 'existing') g.status = 'introduced';
      if (prev.security) g.security = true;
      if (prev.perf_regression) g.perf_regression = true;
    }
    out.push(g);
  }
  for (const [id, prev] of first) {
    if (seen.has(id) || prev.status === 'resolved') continue;
    out.push({
      id,
      status: prev.introduced ? 'introduced' : prev.status,
      severity: prev.severity,
      security: !!prev.security,
      perf_regression: !!prev.perf_regression,
      file: prev.file || null,
      line: prev.line || null,
      ...(prev.call ? { call: prev.call } : {}),
      ...(prev.disputed ? { disputed: `see the round that reported it` } : {}),
      what: leftOut,
      not_re_reported: true,
    });
  }
  return out;
}

/**
 * IDs in this report that an earlier round resolved. A new finding under an
 * old ID would inherit its `/accept`, its grade and its thread.
 */
function reusedIds(rounds, findings) {
  const last = new Map(rounds.flatMap((r) => (r.findings || []).map((f) => [f.id, f.status])));
  return findings.filter((f) => f.status !== 'resolved' && last.get(f.id) === 'resolved').map((f) => f.id);
}

const DATA_RE = new RegExp(`<!-- ${PR_BODY_MARKER} ([A-Za-z0-9+/=]+) -->`);
// What a Claude Code cloud session puts at the end of the PR body, and moves
// back there on every edit. It is a fixed text, so leaving it out hides nothing.
const CLOUD_FOOTER = '\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_';
const CLOUD_FOOTER_RE = new RegExp(`(?<!\\n)\\n+${CLOUD_FOOTER.trimStart().replace(/[[\]().]/g, '\\$&')}`, 'g');

/**
 * The PR body as scope: without the hidden data, which the author's agent
 * updates after each run of the verify skill, without the cloud's footer, and
 * with the line breaks GitHub's web editor changes put back.
 */
function scopeText(body) {
  // Only the one marker readAuthorData() reads: any other is text.
  const text = body.replace(/\r\n/g, '\n').replace(new RegExp(`\\n*${DATA_RE.source}`), '');
  return text.replace(CLOUD_FOOTER_RE, '').trimEnd();
}

/** Round 1's scope snapshot: hashes of the PR body and the linked issue (null when none is linked). */
function snapshotScope({ body: raw, issue }) {
  const body = scopeText(raw);
  return {
    body_sha256: sha256(body),
    body_length: body.length,
    issue: issue ? { number: issue.number, title: issue.title, sha256: sha256(issue.body), length: issue.body.length } : null,
  };
}

/**
 * The PR body against round 1's snapshot. The body is append-only: the
 * snapshot must still be its prefix, and anything after it goes under a
 * `## Scope changes` heading as dated entries (`- 2026-12-19 …`). The
 * entries are scope and listed for the human; any other change is flagged.
 * When round 1 linked an issue, no issue now, or another one, is flagged.
 */
function scopeChanges(snapshot, raw, currentIssue) {
  const body = scopeText(raw);
  let length = snapshot.body_length;
  let intact = sha256(body.slice(0, length)) === snapshot.body_sha256;
  // A round from before the cloud's footer was left out hashed it as the body's
  // end, with up to two more line breaks above it.
  for (let more = 0; !intact && more <= 2; more++) {
    const footer = '\n'.repeat(more) + CLOUD_FOOTER;
    length = snapshot.body_length - footer.length;
    intact = length > 0 && sha256(body.slice(0, length) + footer) === snapshot.body_sha256;
  }
  const prefix = body.slice(0, length);
  const flags = [];
  if (!intact) flags.push('the PR body was edited above the scope log; only dated entries under "## Scope changes" may be added');
  const entries = [];
  const suffix = intact ? body.slice(length) : '';
  if (suffix.trim()) {
    // Appending to a scope log round 1 already had, or starting one now.
    let inLog = SCOPE_HEADING_RE.test(prefix);
    for (const line of suffix.split(/\r?\n/)) {
      if (!line.trim()) continue;
      if (/^##\s+Scope changes\s*$/i.test(line.trim())) {
        inLog = true;
        continue;
      }
      if (!inLog) {
        flags.push('text was added to the PR body outside a "## Scope changes" section');
        continue;
      }
      const m = line.match(SCOPE_ENTRY_RE);
      if (m) entries.push({ date: m[1], text: m[2] });
      else if (/^\s{2,}\S/.test(line) && entries.length) entries[entries.length - 1].text += ` ${line.trim()}`;
      else flags.push('a line under "## Scope changes" is not a dated entry (- YYYY-MM-DD …)');
    }
  }
  const was = snapshot.issue;
  if (was && (!currentIssue || currentIssue.number !== was.number)) {
    flags.push(`issue #${was.number}, linked on round 1, ${currentIssue ? `is no longer the linked issue (#${currentIssue.number} is)` : "is no longer linked or can't be read"}; the review keeps round 1's scope`);
  } else if (was && sha256(currentIssue.body) !== was.sha256) {
    flags.push(`issue #${was.number} was edited after round 1; the review keeps round 1's scope`);
  }
  return { intact, entries: entries.map((e) => ({ date: e.date, text: cleanText(e.text, SCOPE_TEXT_LIMIT) })), flags: [...new Set(flags)] };
}

/**
 * The author's data in the PR body (written by pr-data.js):
 * `{ data, error }`. No marker is no data; a marker that can't be read is an
 * error, because it may have claimed a one-way door.
 */
function readAuthorData(body) {
  const failed = (why) => ({ data: {}, error: `the author's data in the PR body can't be read (${why}), so any one-way-door claim in it is lost` });
  if (!body.includes(`<!-- ${PR_BODY_MARKER}`)) return { data: {}, error: null };
  const m = body.match(DATA_RE);
  if (!m) return failed('the marker is malformed');
  if (body.split(`<!-- ${PR_BODY_MARKER}`).length > 2) return failed('there is more than one marker');
  let data;
  try {
    data = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8'));
  } catch {
    return failed('it is not valid JSON');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return failed('it is not an object');
  if (data.one_way_door !== undefined && typeof data.one_way_door !== 'boolean') return failed('"one_way_door" is not true or false');
  if (data.runtime_ran !== undefined && typeof data.runtime_ran !== 'string') return failed('"runtime_ran" is not text');
  return { data, error: null };
}

/** The PR body with `data` as its hidden data, in place of any it had. */
function writeAuthorData(body, data) {
  const marker = `<!-- ${PR_BODY_MARKER} ${Buffer.from(JSON.stringify(data), 'utf8').toString('base64')} -->`;
  const old = new RegExp(`<!-- ${PR_BODY_MARKER} [^>]*-->`);
  return old.test(body) ? body.replace(old, marker) : `${body.trimEnd()}\n\n${marker}\n`;
}

/**
 * The head-side lines each file's diff hunks cover, from the pull request
 * files API (`[{ filename, patch }]`): GitHub accepts an inline comment only
 * on these lines. With `addedOnly`, just the lines the PR adds.
 */
function diffLines(files, { addedOnly = false } = {}) {
  const map = new Map();
  for (const file of files || []) {
    const lines = new Set();
    let line = 0;
    for (const row of String(file.patch || '').split('\n')) {
      const hunk = row.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (hunk) {
        line = Number(hunk[1]);
        continue;
      }
      if (!line || row.startsWith('\\')) continue;
      if (row.startsWith('-')) continue;
      if (!addedOnly || row.startsWith('+')) lines.add(line);
      line++;
    }
    map.set(file.filename, lines);
  }
  return map;
}

function lineRange(line) {
  if (line === null || line === undefined) return null;
  const m = String(line).match(/^(\d+)(?:-(\d+))?$/);
  if (!m) return null;
  return { start: Number(m[1]), end: Number(m[2] || m[1]) };
}

/**
 * Whether a finding's details are withheld: security on a public repo, or
 * existing security anywhere. Anything but a plain `false` counts as public:
 * posting security details can't be undone.
 */
function isWithheld(f, { publicRepo } = {}) {
  return !!f.security && (publicRepo !== false || f.status === 'existing');
}

/** The findings still open whose details are withheld. */
const openWithheld = (findings, { publicRepo }) => findings.filter((f) => f.status !== 'resolved' && isWithheld(f, { publicRepo }));

/** The finding as it may be shown. */
function withhold(f, { publicRepo }) {
  if (!isWithheld(f, { publicRepo })) return f;
  return {
    id: f.id,
    status: f.status,
    severity: f.severity,
    security: true,
    withheld: true,
    what: publicRepo !== false ? 'security finding: details withheld on a public repo' : 'existing security finding: details withheld',
  };
}

/**
 * Inline comments for open findings on lines inside the diff that have no
 * thread yet; everything else stays in the summary.
 */
function planInline(findings, lines, threads, { publicRepo } = {}) {
  const inline = [];
  const summaryOnly = [];
  for (const f of findings) {
    if (f.status === 'resolved') continue;
    if (threads[f.id]) continue;
    const range = lineRange(f.line);
    const fileLines = f.file ? lines.get(f.file) : null;
    const inDiff = range && fileLines && Array.from({ length: range.end - range.start + 1 }, (_, i) => range.start + i).every((n) => fileLines.has(n));
    if (isWithheld(f, { publicRepo }) || !inDiff || f.not_re_reported) {
      summaryOnly.push(f.id);
      continue;
    }
    const c = { id: f.id, path: f.file, line: range.end, side: 'RIGHT', body: inlineBody(f) };
    if (range.start !== range.end) {
      c.start_line = range.start;
      c.start_side = 'RIGHT';
    }
    inline.push(c);
  }
  return { inline, summaryOnly };
}

function inlineBody(f) {
  return [`**[${f.severity}] ${f.id}** — ${f.what}`, '', detailLines(f).join('\n')].join('\n').trim();
}

/**
 * Whether an introduced finding is for this PR to fix. A CRITICAL or HIGH
 * is, whatever the reviewer called it, since it blocks. One whose call isn't
 * known counts too: a wasted fix costs less than a missed one.
 */
function isToFix(f) {
  return f.status === 'introduced' && (RANK[f.severity] >= RANK.HIGH || f.call !== 'not contained');
}

/**
 * The containment call in words, or null when there is none to show: a code
 * owner's `/accept` answers it, and a finding not reported again has its
 * details, the call among them, in an earlier round.
 */
function callLine(f) {
  if (f.status !== 'introduced' || f.accepted || f.not_re_reported) return null;
  if (RANK[f.severity] >= RANK.HIGH) return 'must fix';
  if (f.call === 'contained') return 'contained: fix it in this PR';
  if (f.call !== 'not contained') return null;
  return `not contained${f.call_test ? ` (${f.call_test})` : ''}${f.call_reason ? `: ${f.call_reason}` : ''}`;
}

function detailLines(f) {
  const out = [];
  if (f.impact) out.push(`- **Impact:** ${f.impact}`);
  if (f.consequence) out.push(`- **Consequence:** ${f.consequence}`);
  if (f.blast_radius) out.push(`- **Blast radius:** ${f.blast_radius}`);
  if (f.trigger) out.push(`- **Trigger:** ${f.trigger}`);
  if (f.evidence || typeof f.reversible === 'boolean') {
    const bits = [];
    if (f.evidence) bits.push(`evidence: ${f.evidence}`);
    if (typeof f.reversible === 'boolean') bits.push(f.reversible ? 'reversible' : 'not reversible');
    out.push(`- ${bits.join(' · ')}`);
  }
  if (f.fix) out.push(`- **Fix:** ${f.fix}`);
  const call = callLine(f);
  if (call) out.push(`- **Call:** ${call}`);
  if (f.disputed) out.push(`- **Reviewer disputes:** ${f.disputed}`);
  return out;
}

/**
 * Threads to resolve: a finding with a thread that this round is the first
 * to report resolved, or, as a `retry`, that an earlier one did, since
 * closing it may have failed then. The reviewer lists a resolved finding
 * again each round, and its ID is never used for another.
 */
function threadsToResolve(threads, findings, rounds = []) {
  const ids = (list) => new Set(list.filter((f) => f.status === 'resolved').map((f) => f.id));
  const now = ids(findings);
  const before = ids(rounds.flatMap((r) => r.findings));
  return Object.entries(threads || {})
    .filter(([id]) => now.has(id) || before.has(id))
    .map(([id, thread]) => ({ id, thread, ...(before.has(id) ? { retry: true } : {}) }));
}

/**
 * The machine-readable status the authoring agent reads. `blocked` is an
 * open introduced CRITICAL or HIGH that no code owner accepted; only
 * `clean` passes the check. A review that didn't run never gets here:
 * review-round.js reports it as `review-failed` or `guard-failed`.
 */
function statusOf({ findings, accepted = [] }) {
  const acc = new Set([...accepted].map((id) => String(id).toUpperCase()));
  const blocking = findings.some((f) => f.status === 'introduced' && RANK[f.severity] >= RANK.HIGH && !acc.has(f.id));
  return blocking ? 'blocked' : 'clean';
}

/** The changed harness files as one line: the ones that set rules by name, the rest as a count per folder. */
function harnessLine(paths) {
  const named = HARNESS_NAMED.flatMap((re) => paths.filter((p) => re.test(p)));
  const shown = named.slice(0, HARNESS_NAMES_MAX).map((p) => codeSpan(p));
  if (named.length > shown.length) shown.push(`${named.length - shown.length} more like these`);
  const folders = HARNESS_FOLDERS.map((dir) => {
    const rest = paths.filter((p) => p.startsWith(dir) && !named.includes(p)).length;
    return rest ? `${codeSpan(dir)} (${rest}${named.some((p) => p.startsWith(dir)) ? ' more' : ''})` : '';
  }).filter(Boolean);
  return `${paths.length} harness file${paths.length === 1 ? '' : 's'} changed: ${[...shown, ...folders].join(', ')}`;
}

/** Where a withheld finding's details are, when the private report is on. */
function withheldLine(f, { id, sent, failed }) {
  if (sent[f.id]) return `${f.id}: details in private report ${id}`;
  return `${f.id}: details withheld and not in a private report${failed ? ` (${failed})` : ''}: run a security review locally`;
}

/**
 * What the human must look at before merging, most important first, so a
 * summary that runs out of room cuts from the end: findings, the one-way
 * door, gaps, scope flags, withheld security, fix rounds, then the changed
 * harness files on one line, the author's scope entries, and ignored commands, one line per author and reason with a
 * count. `scope` is null on round 1.
 */
function needsHumanReview({ findings, accepted, oneWay, gaps, changedPaths, scope, ignored, fixRounds, publicRepo, privateReport = null }) {
  const items = [];
  const open = findings.filter((f) => f.status === 'introduced' && RANK[f.severity] >= RANK.MEDIUM);
  for (const f of open) {
    const by = accepted.get(f.id);
    items.push(by ? `${f.severity} ${f.id} accepted by @${by.author}: ${by.reason}` : `${f.severity} ${f.id} unresolved`);
  }
  for (const f of findings.filter((x) => x.disputed && x.status === 'introduced')) items.push(`${f.id}: the reviewer disputes its first grade`);
  if (oneWay.one_way) items.push(`one-way door (${oneWay.sources.map((s) => s.source).join(', ')})`);
  if (oneWay.override) items.push(`one-way door overridden by @${oneWay.override.author}: ${oneWay.override.reason}`);
  for (const gap of gaps) items.push(gap);
  if (scope) for (const flag of scope.flags) items.push(flag);
  const withheld = openWithheld(findings, { publicRepo });
  if (privateReport) for (const f of withheld) items.push(withheldLine(f, privateReport));
  else if (withheld.length) items.push(`${withheld.length} security finding${withheld.length === 1 ? '' : 's'} with details withheld: run a security review locally`);
  if (fixRounds > 0) items.push(`agent fix rounds so far: ${fixRounds}`);
  const harness = changedPaths.filter((p) => HARNESS_RE.test(p));
  if (harness.length) items.push(harnessLine(harness));
  if (scope) for (const e of scope.entries) items.push(`scope change ${e.date}: ${e.text}`);
  const groups = new Map();
  for (const i of ignored) {
    const key = JSON.stringify([i.command, i.author, i.why]);
    groups.set(key, { ...i, n: ((groups.get(key) || {}).n || 0) + 1 });
  }
  for (const g of groups.values()) items.push(`ignored ${g.command} from @${g.author}${g.n > 1 ? ` (${g.n} times)` : ''}: ${g.why}`);
  return items;
}

/** The state stored in the round comment: IDs and grades only, never a finding's text. */
function stateOf({ round, headSha, findings, accepted, needs, threads, scope, status, risk, oneWay, publicRepo, baseRef, reviewedIn, reviewerGaps, privateReport }) {
  return {
    round,
    head_sha: headSha,
    base_ref: baseRef,
    // The round whose comment holds the reviewer's text: an earlier one
    // when this round only graded again.
    reviewed_in: reviewedIn,
    ...(reviewerGaps ? { reviewer_gaps: reviewerGaps } : {}),
    needs_sha256: sha256(JSON.stringify(needs)),
    status,
    risk: risk ? risk.label : null,
    findings: findings.map((f) => {
      const keep = { id: f.id, status: f.status, severity: f.severity, security: !!f.security };
      if (f.perf_regression) keep.perf_regression = true;
      if (f.disputed) keep.disputed = true;
      if (f.status === 'introduced' && f.call) keep.call = f.call;
      if (accepted.has(f.id)) keep.accepted = true;
      if (!f.security && f.file) {
        keep.file = f.file;
        keep.line = f.line || null;
      }
      return keep;
    }),
    threads: threads || {},
    ...(oneWay.keys.length ? { door: oneWay.keys } : {}),
    ...(scope ? { scope } : {}),
    ...(publicRepo ? { public_repo: true } : {}),
    // { id, sent: { finding ID: comment ID }, failed }: private-report.js.
    ...(privateReport ? { private_report: privateReport } : {}),
  };
}

/** Where a finding is, as a code span after a space, or ''. */
const whereSpan = (f) => (f.file ? ` ${codeSpan(`${f.file}${f.line ? `:${f.line}` : ''}`)}` : '');

function bullet(f, { publicRepo, detail }) {
  const shown = withhold(f, { publicRepo });
  const where = shown.withheld ? '' : whereSpan(f);
  const raised = f.severity_reported ? ` (first graded ${f.severity}; this round said ${f.severity_reported})` : '';
  const perf = shown.perf_regression ? ' (serious performance regression)' : '';
  const head = `- **[${shown.severity}]** ${shown.id}${where}${perf} — ${shown.what}${raised}`;
  if (!detail || shown.withheld) return head;
  return [head, ...detailLines(f).map((l) => `  ${l}`)].join('\n');
}

/**
 * A finding as a round's comment shows it: `{ severity, where, what }`, the
 * reverse of bullet(). Null when that comment has no text of its own for it:
 * the round didn't report it, or its line was cut for length.
 */
function readBullet(comment, id) {
  for (const line of comment.split('\n')) {
    const m = line.match(/^- \*\*\[([A-Z]+)\]\*\* (F\d+)(?: (`[^`]*`))?(?: \(serious performance regression\))? — (.*)$/);
    if (m && m[2] === id && m[4] !== LEFT_OUT && !/^details in round \d+$/.test(m[4])) return { severity: m[1], where: m[3] || null, what: m[4] };
  }
  return null;
}

const sectionHead = ({ title, note }) => `\n### ${title}\n${note ? `${note}\n` : ''}`;
const fullSize = (section) => sectionHead(section).length + section.items.reduce((n, i) => n + i.full.length + 1, 0);

/**
 * Each section's budget out of `room` characters: what it needs, if that is
 * within its share of the room the others leave, else that share. When
 * everything fits, everything gets what it needs (up to SECTION_MAX).
 */
function sectionBudgets(sections, room) {
  const budgets = {};
  let open = Object.keys(SECTION_SHARES).filter((name) => sections[name].items.length);
  const need = Object.fromEntries(open.map((name) => [name, Math.min(fullSize(sections[name]), SECTION_MAX[name] || Infinity)]));
  let left = Math.max(0, room);
  for (;;) {
    const total = open.reduce((n, name) => n + SECTION_SHARES[name], 0);
    const share = (name) => Math.floor((left * SECTION_SHARES[name]) / total);
    const fits = open.filter((name) => need[name] <= share(name));
    if (!fits.length) {
      for (const name of open) budgets[name] = share(name);
      return budgets;
    }
    for (const name of fits) budgets[name] = need[name];
    left -= fits.reduce((n, name) => n + need[name], 0);
    open = open.filter((name) => !fits.includes(name));
  }
}

/**
 * One section within `budget` characters: every item in full, else the last
 * ones in their short form, else the last ones left out behind a count (and
 * their IDs, as far as they fit). Items: `{ full, short, id }`.
 */
function fitSection(section, budget) {
  const { items } = section;
  const head = sectionHead(section);
  const lines = items.map((i) => i.full);
  let size = fullSize(section);
  const full = size <= budget;
  for (let i = items.length - 1; i >= 0 && size > budget; i--) {
    size -= lines[i].length - items[i].short.length;
    lines[i] = items[i].short;
  }
  if (size > budget) {
    const tailRoom = Math.min(600, Math.floor(budget / 4));
    while (lines.length && size + tailRoom > budget) size -= lines.pop().length + 1;
    const dropped = items.slice(lines.length);
    let tail = `- and ${dropped.length} more, cut for length`;
    dropped.filter((i) => i.id).forEach((i, n) => {
      const next = `${n ? ', ' : ': '}${i.id}`;
      if (tail.length + next.length < tailRoom) tail += next;
    });
    lines.push(tail);
  }
  return { text: `${head}${lines.join('\n')}\n`, full };
}

/**
 * The round's summary comment, within GitHub's 65,536-character limit. The
 * hidden state goes in whole, since it holds no finding text, and the
 * sections share the rest (SECTION_SHARES), so no list can push another out.
 * Every string is already clean (untrusted.js).
 */
function renderSummary({ round, headSha, status, risk, oneWay, findings, needs, gaps, accepted, publicRepo, threads, scope, runtime, baseRef, reviewedIn = round, reviewerGaps = 0, privateReport = null }, limit = COMMENT_LIMIT) {
  const state = encodeState(stateOf({ round, headSha, findings, accepted, needs, threads, scope, status, risk, oneWay, publicRepo, baseRef, reviewedIn, reviewerGaps, privateReport }));
  const line = (text) => ({ full: `- ${text}`, short: `- ${text}` });
  const item = (detail) => (finding) => {
    const by = accepted.get(finding.id);
    const f = by ? { ...finding, accepted: true } : finding;
    const ok = by ? `\n  - **Accepted** by @${by.author}: ${by.reason}` : '';
    return { id: `${f.id} [${f.severity}]`, full: bullet(f, { publicRepo, detail }) + ok, short: bullet(f, { publicRepo, detail: false }) + ok };
  };
  const introduced = findings.filter((f) => f.status === 'introduced');
  const sections = {
    door: { title: 'One-way door', items: oneWay.sources.flatMap((s) => s.detail.map((d) => line(`${s.source}: ${d}`))) },
    needs: { title: 'Needs human review', items: (needs.length ? needs : ['nothing beyond a normal review']).map(line) },
    gaps: { title: 'Gaps', items: gaps.map(line) },
    unresolved: { title: 'Unresolved findings', items: introduced.filter((f) => RANK[f.severity] >= RANK.MEDIUM).map(item(true)) },
    low: { title: 'LOW: your call', note: 'Each one: open a follow-up issue, or leave it as fine.', items: introduced.filter((f) => f.severity === 'LOW').map(item(true)) },
    existing: { title: 'Existing', items: findings.filter((f) => f.status === 'existing').map(item(false)) },
    resolved: { title: 'Resolved this round', items: findings.filter((f) => f.status === 'resolved').map(item(false)) },
  };
  const top = [
    `## Claude review — round ${round}`,
    '',
    `**Status:** \`${status}\` · **Risk:** ${risk.label} · **Commit:** \`${headSha.slice(0, 7)}\``,
    ...(reviewedIn === round ? [] : [`Graded again without a new review: the findings' details are in round ${reviewedIn}'s comment.`]),
  ];
  const head = [
    ...top,
    ...(risk.reasons.length ? [`**Why:** ${risk.reasons.join('; ')}`] : []),
    `**Runtime verification:** ${runtime.result}${runtime.claims.length ? ` (${runtime.claims.join('; ')})` : ''}`,
    ...(oneWay.flagged ? [`**One-way door:** ${oneWay.one_way ? 'yes' : `overridden by @${oneWay.override.author}`}`] : []),
    '',
  ].join('\n');
  const note = '\n_Shortened: some lists or details are cut._\n';
  const room = limit - head.length - note.length - state.length - 1;
  const budgets = sectionBudgets(sections, room);
  let mode = 'full';
  const body = SECTION_ORDER.filter((name) => name in budgets).map((name) => {
    const fitted = fitSection(sections[name], budgets[name]);
    if (!fitted.full) mode = 'short';
    return fitted.text;
  });
  const text = `${head}${body.join('')}${mode === 'full' ? '' : note}\n${state}`;
  if (text.length <= limit) return { text, mode };
  // Next to no room is left beside the state.
  const minimal = `${top.join('\n')}\n\n${findings.length} findings; see the inline comments.\n\n${state}`;
  if (minimal.length > limit) throw new Error(`the round state alone (${state.length} characters) exceeds the ${limit}-character comment limit`);
  return { text: minimal, mode: 'minimal' };
}

/**
 * Whether this run needs the model. A commit's review holds until the commit
 * or the base branch changes, so an edit to the PR body, or a re-run after a
 * code owner's command, only grades the last round again. Any other manual
 * re-run asks for a fresh review. `commands` are the times of the code
 * owner's commands.
 */
function needsReview(rounds, { headSha, baseRef, rerun, commands }) {
  const last = rounds[rounds.length - 1];
  if (!last || isStale(last.head_sha, headSha) || last.base_ref !== baseRef) return true;
  return rerun && !commands.some((at) => at > last.created_at);
}

/** One finding as a line of the overview comment (overview.js). */
function overviewLine(f, { publicRepo }) {
  const shown = withhold(f, { publicRepo });
  const where = shown.withheld ? '' : whereSpan(f);
  return `- **${shown.id}** [${shown.severity}]${shown.status === 'existing' ? ' existing' : ''}${where} — ${shown.what}`;
}

module.exports = {
  detailLines,
  whereSpan,
  openWithheld,
  isToFix,
  readBullet,
  needsReview,
  overviewLine,
  MARKER,
  PR_BODY_MARKER,
  COMMENT_LIMIT,
  STATUSES,
  sha256,
  encodeState,
  decodeState,
  readRounds,
  isStale,
  nextRound,
  applyFirstGrades,
  reusedIds,
  scopeText,
  snapshotScope,
  scopeChanges,
  readAuthorData,
  writeAuthorData,
  diffLines,
  isWithheld,
  withhold,
  planInline,
  threadsToResolve,
  statusOf,
  needsHumanReview,
  stateOf,
  renderSummary,
};
