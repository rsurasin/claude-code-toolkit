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
const { RANK, normalizeLogin } = require('./risk');

const MARKER = 'claude-code-toolkit:review-round';
const PR_BODY_MARKER = 'claude-code-toolkit:pr-body';
const COMMENT_LIMIT = 65536;
const NEEDS_ITEM_LIMIT = 500;
// How many Needs human review items each shortened summary keeps.
const NEEDS_SHOWN = { short: 50, counts: 20 };
// How many changed harness files, and one-way-door paths, are named one by one.
const HARNESS_SHOWN = 20;
const DOOR_PATHS_SHOWN = 5;
const STATUSES = ['clean', 'blocked', 'review-failed', 'guard-failed'];
const HARNESS_RE = /^(?:AGENTS\.md|CLAUDE\.md|REVIEW\.md|\.agents\/|\.claude\/|\.github\/|ci\/)|(?:^|\/)(?:AGENTS|CLAUDE)\.md$/;
// Harness files in the order they are named, so the cut never drops these first.
const HARNESS_ORDER = [/^REVIEW\.md$/, /(?:^|\/)(?:AGENTS|CLAUDE)\.md$/, /^\.github\//, /^ci\//, /^\.agents\//, /^\.claude\//];
const SCOPE_HEADING_RE = /^##\s+Scope changes\s*$/im;
const SCOPE_ENTRY_RE = /^(?:[-*]\s+|#{3,6}\s+)(\d{4}-\d{2}-\d{2})\b[:\s—–-]*(.*)$/;

/** Throws unless `value` passes `ok`: a missing input never reads as "nothing to see". */
function required(name, value, ok, what) {
  if (!ok(value)) throw new Error(`${name} must be ${what}, got ${value === undefined ? 'nothing' : JSON.stringify(value)}`);
  return value;
}
const isList = (v) => Array.isArray(v);
const isBool = (v) => typeof v === 'boolean';

const sha256 = (text) => crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
// Every `<`, so no text from the author or reviewer can open an HTML
// comment or tag (an unclosed `<details>` would fold everything below it).
const escapeHtml = (text) => String(text).replace(/</g, '&lt;');
const cut = (text, n = NEEDS_ITEM_LIMIT) => (String(text).length > n ? `${String(text).slice(0, n - 1)}…` : String(text));

function encodeState(state) {
  return `<!-- ${MARKER} ${Buffer.from(JSON.stringify(state), 'utf8').toString('base64')} -->`;
}

/**
 * The state in a comment body: `null` without the marker, `{ error }` if it
 * can't be read. renderSummary writes the real marker last and escapes
 * every `<` in everything above it, so only the last marker counts: one in
 * quoted text above it never does.
 */
function decodeState(body) {
  const all = [...String(body || '').matchAll(new RegExp(`<!-- ${MARKER} ([A-Za-z0-9+/=]+) -->`, 'g'))];
  const m = all.length ? all[all.length - 1] : null;
  if (!m) return String(body || '').includes(MARKER) ? { error: 'the marker is malformed' } : null;
  try {
    return JSON.parse(Buffer.from(m[1], 'base64').toString('utf8'));
  } catch (err) {
    return { error: `the hidden JSON does not parse (${err.message})` };
  }
}

const loginOf = (c) => normalizeLogin((c.author && c.author.login) || (c.user && c.user.login));
const createdOf = (c) => c.createdAt || c.created_at || '';

/**
 * The trusted earlier rounds, from the PR's comments (oldest first):
 * `{ rounds, errors, ignored }`. Comments come from GraphQL with
 * `lastEditedAt` (null when never edited). `gh pr view --json comments`
 * gives only `includesCreatedEdit` and the REST API neither, so a round
 * comment without `lastEditedAt` is an error. A round comment by the
 * review App that was edited, can't be read, or breaks the round sequence
 * is an error, and the caller fails closed. A comment by anyone else that
 * carries the marker (a human quoting a round) is never trusted as state,
 * so it is only listed in `ignored`: failing on it would let any commenter
 * block the review. `comments` has no default: a failed fetch must not
 * read as round 1, which would lose every first grade.
 */
function readRounds(comments, { botLogin } = {}) {
  const bot = normalizeLogin(botLogin);
  if (!bot) throw new Error('readRounds needs the review App\'s login');
  required('comments', comments, isList, "the PR's comments (empty when there are none)");
  const errors = [];
  const rounds = [];
  const ignored = [];
  const sorted = [...comments].sort((a, b) => String(createdOf(a)).localeCompare(String(createdOf(b))));
  for (const c of sorted) {
    if (!String(c.body || '').includes(MARKER)) continue;
    const id = c.id || c.databaseId || '?';
    if (loginOf(c) !== bot) {
      ignored.push({ author: loginOf(c) || 'an unknown author', command: 'a review-round marker', why: `only ${bot}'s round comments carry review state` });
      continue;
    }
    if (c.lastEditedAt === undefined) {
      errors.push(`review round comment ${id} doesn't say whether it was edited: fetch comments through GraphQL with lastEditedAt`);
      continue;
    }
    if (c.lastEditedAt !== null) {
      errors.push(`review round comment ${id} was edited at ${c.lastEditedAt}, so its state can't be trusted`);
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
    rounds.push({ ...state, comment_id: id });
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
 * The round this run posts. Each round after the first reviews fixes, so
 * `fix_rounds` is the number of rounds before this one minus the first.
 * It is recorded for the human, never a reason to fail.
 */
function nextRound(rounds) {
  const round = rounds.length + 1;
  return { round, kind: round === 1 ? 'review' : 're-review', fix_rounds: round - 1 };
}

/**
 * A first grade holds: a finding keeps the highest severity any round gave
 * it, is never re-tagged existing after being introduced, and keeps its
 * security and serious-performance-regression marks. A finding an
 * earlier round reported open that this report leaves out stays open,
 * marked `not_re_reported`, until a round reports it resolved.
 */
function applyFirstGrades(rounds, findings) {
  const first = new Map();
  for (const r of rounds) {
    for (const f of r.findings || []) {
      const prev = first.get(f.id) || { severity: f.severity, introduced: false, security: false, perf_regression: false };
      if (RANK[f.severity] > RANK[prev.severity]) prev.severity = f.severity;
      prev.introduced = prev.introduced || f.status === 'introduced';
      prev.security = prev.security || !!f.security;
      prev.perf_regression = prev.perf_regression || !!f.perf_regression;
      prev.status = f.status;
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
      what: 'reported in an earlier round and not reported again',
      not_re_reported: true,
    });
  }
  return out;
}

/** Round 1's scope snapshot: hashes of the PR body and the linked issue. */
function snapshotScope({ body = '', issue = null } = {}) {
  return {
    body_sha256: sha256(body),
    body_length: String(body).length,
    issue: issue
      ? { number: issue.number, title: issue.title || '', sha256: sha256(issue.body || ''), length: String(issue.body || '').length }
      : null,
  };
}

/**
 * The PR body against round 1's snapshot. The body is append-only: the
 * snapshot must still be its prefix, and anything after it goes under a
 * `## Scope changes` heading as dated entries (`- 2026-12-19 …`). The
 * entries are scope and listed for the human; any other change is flagged.
 * When round 1 linked an issue, `currentIssue` is required: `null` (the
 * issue can't be read any more) is flagged, never skipped.
 */
function scopeChanges(snapshot, currentBody, currentIssue) {
  required('currentBody', currentBody, (v) => typeof v === 'string', "the PR body's text");
  if (snapshot.issue && currentIssue === undefined) {
    throw new Error(`currentIssue must be issue #${snapshot.issue.number} as it is now (null if it can't be read), got nothing`);
  }
  const body = currentBody;
  const prefix = body.slice(0, snapshot.body_length);
  const intact = sha256(prefix) === snapshot.body_sha256;
  const flags = [];
  if (!intact) flags.push('the PR body was edited above the scope log; only dated entries under "## Scope changes" may be added');
  const entries = [];
  const suffix = intact ? body.slice(snapshot.body_length) : '';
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
      if (m) entries.push({ date: m[1], text: m[2].trim() });
      else if (/^\s{2,}\S/.test(line) && entries.length) entries[entries.length - 1].text += ` ${line.trim()}`;
      else flags.push('a line under "## Scope changes" is not a dated entry (- YYYY-MM-DD …)');
    }
  }
  if (snapshot.issue && currentIssue === null) {
    flags.push(`issue #${snapshot.issue.number} can't be read any more; the review keeps round 1's scope`);
  } else if (snapshot.issue && sha256(currentIssue.body || '') !== snapshot.issue.sha256) {
    flags.push(`issue #${snapshot.issue.number} was edited after round 1; the review keeps round 1's scope`);
  }
  return { intact, entries, flags: [...new Set(flags)] };
}

/** The author's data in the PR body (written by the PR renderer), or `{}`. */
function readAuthorData(body) {
  const m = String(body || '').match(new RegExp(`<!-- ${PR_BODY_MARKER} ([A-Za-z0-9+/=]+) -->`));
  if (!m) return {};
  try {
    const data = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

/**
 * The head-side lines each file's diff hunks cover, from the pull request
 * files API (`[{ filename, patch }]`): GitHub accepts an inline comment only
 * on these lines.
 */
function diffLines(files) {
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
      lines.add(line);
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
 * existing security anywhere. `publicRepo` has no default: a failed
 * visibility lookup must not post security details, which can't be undone.
 */
function isWithheld(f, { publicRepo } = {}) {
  required('publicRepo', publicRepo, isBool, 'true or false (the repo\'s visibility)');
  return !!f.security && (publicRepo || f.status === 'existing');
}

/** The finding as it may be shown. */
function withhold(f, { publicRepo }) {
  if (!isWithheld(f, { publicRepo })) return f;
  return {
    id: f.id,
    status: f.status,
    severity: f.severity,
    security: true,
    withheld: true,
    what: publicRepo ? 'security finding: details withheld on a public repo' : 'existing security finding: details withheld',
  };
}

/**
 * Inline comments for open findings on lines inside the diff that have no
 * thread yet; everything else stays in the summary.
 */
function planInline(findings, lines, threads, { publicRepo } = {}) {
  required('publicRepo', publicRepo, isBool, 'true or false (the repo\'s visibility)');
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
  return escapeHtml([`**[${f.severity}] ${f.id}** — ${f.what}`, '', detailLines(f).join('\n')].join('\n').trim());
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
  if (f.disputed) out.push(`- **Reviewer disputes:** ${f.disputed}`);
  return out;
}

/** Threads to resolve: a finding with a thread that this round reports resolved. */
function threadsToResolve(threads, findings) {
  const resolved = new Set(findings.filter((f) => f.status === 'resolved').map((f) => f.id));
  return Object.entries(threads || {})
    .filter(([id]) => resolved.has(id))
    .map(([id, thread]) => ({ id, thread }));
}

/**
 * The machine-readable status the authoring agent reads. `blocked` is an
 * open introduced CRITICAL or HIGH that no code owner accepted; only
 * `clean` passes the check, so a review that ran must pass its `findings`
 * (empty when there are none): leaving them out throws, never reads clean.
 */
function statusOf({ guardFailed = false, reviewFailed = false, findings, accepted = [] } = {}) {
  if (guardFailed) return 'guard-failed';
  if (reviewFailed) return 'review-failed';
  if (!Array.isArray(findings)) throw new Error(`findings must be a list (empty when there are none), got ${JSON.stringify(findings)}`);
  const acc = new Set([...accepted].map((id) => String(id).toUpperCase()));
  const blocking = findings.some((f) => f.status === 'introduced' && RANK[f.severity] >= RANK.HIGH && !acc.has(f.id));
  return blocking ? 'blocked' : 'clean';
}

/**
 * What the human must look at before merging, most important first, so a
 * shortened summary cuts from the end: findings, the one-way door, gaps,
 * scope flags, withheld security, fix rounds, then each changed harness
 * file (REVIEW.md, AGENTS.md and workflows first; past HARNESS_SHOWN, a
 * count), the author's scope entries, and ignored commands, one line per
 * author and reason with a count. Every item is cut to NEEDS_ITEM_LIMIT
 * characters, so no author or commenter can push the findings out. Only `accepted` has a default (none, which
 * lists more): every other input is required, so one the caller failed to
 * pass throws instead of dropping its items. Pass `[]`, `null` or `0`
 * when there really is none.
 */
function needsHumanReview({ findings, accepted = new Map(), oneWay, gaps, changedPaths, scope, ignored, fixRounds, publicRepo } = {}) {
  required('findings', findings, isList, 'a list (empty when there are none)');
  required('oneWay', oneWay, (v) => v === null || (v && isBool(v.one_way)), "oneWayDoor()'s result (null when it wasn't called)");
  required('gaps', gaps, isList, 'a list (empty when there are none)');
  required('changedPaths', changedPaths, isList, 'a list of paths');
  required('scope', scope, (v) => v === null || (v && isList(v.entries) && isList(v.flags)), "scopeChanges()'s result (null before round 1's snapshot)");
  required('ignored', ignored, isList, 'a list (empty when there are none)');
  required('fixRounds', fixRounds, (v) => Number.isInteger(v) && v >= 0, 'a whole number');
  required('publicRepo', publicRepo, isBool, 'true or false (the repo\'s visibility)');
  const items = [];
  const open = findings.filter((f) => f.status === 'introduced' && RANK[f.severity] >= RANK.MEDIUM);
  for (const f of open) {
    const by = accepted.get(f.id);
    items.push(by ? `${f.severity} ${f.id} accepted by @${by.author}: ${by.reason}` : `${f.severity} ${f.id} unresolved`);
  }
  for (const f of findings.filter((x) => x.disputed && x.status === 'introduced')) items.push(`${f.id}: the reviewer disputes its first grade`);
  if (oneWay && oneWay.one_way) items.push(`one-way door (${oneWay.sources.map((s) => s.source).join(', ')})`);
  if (oneWay && oneWay.override) items.push(`one-way door overridden by @${oneWay.override.author}: ${oneWay.override.reason}`);
  for (const gap of gaps) items.push(gap);
  if (scope) for (const flag of scope.flags) items.push(flag);
  const withheld = findings.filter((f) => f.status !== 'resolved' && isWithheld(f, { publicRepo })).length;
  if (withheld) items.push(`${withheld} security finding${withheld === 1 ? '' : 's'} with details withheld: run a security review locally`);
  if (fixRounds > 0) items.push(`agent fix rounds so far: ${fixRounds}`);
  const rank = (p) => {
    const i = HARNESS_ORDER.findIndex((re) => re.test(p));
    return i === -1 ? HARNESS_ORDER.length : i;
  };
  const harness = changedPaths.filter((p) => HARNESS_RE.test(p)).map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).map((x) => x.p);
  for (const p of harness.slice(0, HARNESS_SHOWN)) items.push(`changed harness file: ${p}`);
  if (harness.length > HARNESS_SHOWN) items.push(`and ${harness.length - HARNESS_SHOWN} more changed harness files`);
  if (scope) for (const e of scope.entries) items.push(`scope change ${e.date}: ${e.text}`);
  const groups = new Map();
  for (const i of ignored) {
    const key = JSON.stringify([i.command, i.author, i.why]);
    groups.set(key, { ...i, n: ((groups.get(key) || {}).n || 0) + 1 });
  }
  for (const g of groups.values()) items.push(`ignored ${g.command} from @${g.author}${g.n > 1 ? ` (${g.n} times)` : ''}: ${g.why}`);
  return items.map((s) => cut(s));
}

/** The state stored in the round comment: IDs and grades only, never a finding's text. */
function stateOf({ round, headSha, findings, threads, scope, status, risk, publicRepo }) {
  return {
    round,
    head_sha: headSha,
    status,
    risk: risk ? risk.label : null,
    findings: findings.map((f) => {
      const keep = { id: f.id, status: f.status, severity: f.severity, security: !!f.security };
      if (f.perf_regression) keep.perf_regression = true;
      if (!f.security && f.file) {
        keep.file = f.file;
        keep.line = f.line || null;
      }
      return keep;
    }),
    threads: threads || {},
    ...(scope ? { scope } : {}),
    ...(publicRepo ? { public_repo: true } : {}),
  };
}

function bullet(f, { publicRepo, detail }) {
  const shown = withhold(f, { publicRepo });
  const where = shown.withheld || !f.file ? '' : ` \`${f.file}${f.line ? `:${f.line}` : ''}\``;
  const raised = f.severity_reported ? ` (first graded ${f.severity}; this round said ${f.severity_reported})` : '';
  const perf = shown.perf_regression ? ' (serious performance regression)' : '';
  const head = `- **[${shown.severity}]** ${shown.id}${where}${perf} — ${shown.what}${raised}`;
  if (!detail || shown.withheld) return head;
  return [head, ...detailLines(f).map((l) => `  ${l}`)].join('\n');
}

/**
 * The round's summary comment, within GitHub's 65,536-character limit:
 * full details first, then one line per finding, then counts only. The
 * hidden state always fits, since it holds no finding text.
 */
function renderSummary({ round, headSha, status, risk, oneWay, findings, needs, gaps, accepted = new Map(), publicRepo, threads, scope = null }, limit = COMMENT_LIMIT) {
  required('findings', findings, isList, 'a list (empty when there are none)');
  required('needs', needs, isList, "needsHumanReview()'s list");
  required('gaps', gaps, isList, 'a list (empty when there are none)');
  required('publicRepo', publicRepo, isBool, 'true or false (the repo\'s visibility)');
  required('threads', threads, (v) => v && typeof v === 'object' && !Array.isArray(v), 'the finding → thread map ({} when there are none)');
  const state = encodeState(stateOf({ round, headSha, findings, threads, scope, status, risk, publicRepo }));
  const groups = {
    unresolved: findings.filter((f) => f.status === 'introduced' && RANK[f.severity] >= RANK.MEDIUM),
    low: findings.filter((f) => f.status === 'introduced' && f.severity === 'LOW'),
    existing: findings.filter((f) => f.status === 'existing'),
    resolved: findings.filter((f) => f.status === 'resolved'),
  };
  const build = (mode) => {
    const lines = [
      `## Claude review — round ${round}`,
      '',
      `**Status:** \`${status}\` · **Risk:** ${risk ? risk.label : 'n/a'} · **Commit:** \`${String(headSha).slice(0, 7)}\``,
    ];
    if (risk && risk.reasons.length) lines.push(`**Why:** ${risk.reasons.join('; ')}`);
    if (oneWay && oneWay.flagged) {
      // The first few matched paths and a count, and each reason cut, so a
      // PR touching many one-way paths can't push the findings out.
      const detail = (d) => {
        if (!Array.isArray(d)) return cut(d);
        const more = d.length - DOOR_PATHS_SHOWN;
        return cut(d.slice(0, DOOR_PATHS_SHOWN).join(', ') + (more > 0 ? `, and ${more} more` : ''));
      };
      const src = oneWay.sources.map((s) => (s.detail ? `${s.source}: ${detail(s.detail)}` : s.source)).join(' · ');
      lines.push(`**One-way door:** ${oneWay.one_way ? 'yes' : 'overridden'} — ${src}`);
    }
    lines.push('', '### Needs human review');
    const shown = mode === 'full' ? needs : needs.slice(0, NEEDS_SHOWN[mode]);
    lines.push(...(needs.length ? shown.map((n) => `- ${n}`) : ['- nothing beyond a normal review']));
    if (shown.length < needs.length) lines.push(`- and ${needs.length - shown.length} more, cut to fit the comment limit`);
    const section = (title, list, detail, note) => {
      if (!list.length) return;
      lines.push('', `### ${title}`);
      if (note) lines.push(note);
      if (mode === 'counts') {
        lines.push(`- ${list.length}: ${list.map((f) => `${f.id} [${f.severity}]`).join(', ')}`);
        return;
      }
      for (const f of list) {
        const by = accepted.get(f.id);
        const b = bullet(f, { publicRepo, detail: detail && mode === 'full' });
        lines.push(by ? `${b}\n  - **Accepted** by @${by.author}: ${by.reason}` : b);
      }
    };
    section('Unresolved findings', groups.unresolved, true);
    section('LOW: your call', groups.low, true, 'Each one: open a follow-up issue, or leave it as fine.');
    section('Existing', groups.existing, false);
    section('Resolved this round', groups.resolved, false);
    if (gaps.length) {
      lines.push('', '### Gaps');
      lines.push(...gaps.map((g) => `- ${g}`));
    }
    if (mode !== 'full') lines.push('', `_Details shortened to fit GitHub's comment limit; the inline comments carry them._`);
    // Scope entries, reasons and finding text come from the PR author and
    // the reviewer: escape every `<` in them, so none can pass for the
    // state marker below or hide text from the human.
    return `${escapeHtml(lines.join('\n'))}\n\n${state}`;
  };
  for (const mode of ['full', 'short', 'counts']) {
    const text = build(mode);
    if (text.length <= limit) return { text, mode };
  }
  const minimal = [`## Claude review — round ${round}`, '', `**Status:** \`${status}\` · **Risk:** ${risk ? risk.label : 'n/a'}`, '', `${findings.length} findings; see the inline comments.`, '', state].join('\n');
  if (minimal.length > limit) throw new Error(`the round state alone (${state.length} characters) exceeds the ${limit}-character comment limit`);
  return { text: minimal, mode: 'minimal' };
}

module.exports = {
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
  snapshotScope,
  scopeChanges,
  readAuthorData,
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
