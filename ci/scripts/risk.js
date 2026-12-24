'use strict';

/**
 * The CI risk rubric: the PR's risk level from the check results, the
 * review's open findings, the one-way-door call and a code owner's
 * overrides. Pure functions, no network: the review workflow gathers the
 * inputs and posts the result. The author never picks the level.
 *
 * Thresholds (each level is the first row that applies, top to bottom):
 * - CRITICAL: failing tests; an open introduced CRITICAL; an open introduced
 *   finding marked a serious performance regression; or a one-way door plus an open introduced
 *   MEDIUM+ finding or a gap (a gate NOT RUN).
 * - HIGH: a one-way door with clean checks; a gap (tests NOT RUN, or
 *   runtime verification NOT RUN while behavior changed); an open
 *   introduced HIGH; or an accepted (disputed) CRITICAL or HIGH.
 * - MEDIUM: an open introduced MEDIUM (contained or not, any round).
 * - LOW: everything else. Open LOW findings and existing findings never
 *   raise the level; runtime verification N/A never does either.
 */

const crypto = require('node:crypto');
const { normalizeLogin, loginOf, distrust, cleanText, codeSpan } = require('./untrusted');

const SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const RANK = Object.fromEntries(SEVERITIES.map((s, i) => [s, i]));
const TESTS = ['PASS', 'FAIL', 'NOT RUN'];
// Where GitHub looks for it, in its order.
const CODEOWNERS_PATHS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'];
const RUNTIME = ['PASS', 'NOT RUN', 'N/A'];
const REASON_LIMIT = 500;

/** The user logins CODEOWNERS names, on any rule. Teams and emails are skipped. */
function parseCodeowners(text) {
  const owners = new Set();
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#.*$/, '').trim();
    if (!line) continue;
    for (const token of line.split(/\s+/).slice(1)) {
      if (/^@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(token)) owners.add(normalizeLogin(token));
    }
  }
  return owners;
}

/**
 * The patterns listed under a `One-way-door paths` heading in REVIEW.md:
 * each bullet's backticked patterns, until the next heading.
 */
function parseOneWayPaths(reviewMd) {
  const patterns = [];
  let inSection = false;
  let inFence = false;
  for (const line of String(reviewMd || '').split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (inFence) continue;
    if (/^#{1,6}\s/.test(line)) {
      inSection = /^#{1,6}\s+One-way-door paths\s*$/i.test(line);
      continue;
    }
    if (inSection && /^\s*[-*]\s/.test(line)) {
      for (const m of line.matchAll(/`([^`]+)`/g)) patterns.push(m[1].trim());
    }
  }
  return patterns.filter(Boolean);
}

/**
 * A gitignore-style glob as a RegExp over repo-relative paths: `**` spans
 * folders, `*` and `?` stay within one, a trailing `/` matches everything
 * under that folder, and a pattern with no `/` but a trailing one matches
 * in any folder (as in .gitignore, `migrations/` matches
 * `db/migrations/001.sql`). A pattern without the trailing `/` matches a
 * file of that name or everything in a folder of that name
 * (`supabase/migrations` matches `supabase/migrations/001.sql`).
 */
function globToRegExp(pattern) {
  let p = String(pattern).trim().replace(/^\.\//, '');
  const anchored = p.startsWith('/');
  if (anchored) p = p.slice(1);
  const folder = p.endsWith('/');
  const anyFolder = !anchored && !(folder ? p.slice(0, -1) : p).includes('/');
  if (folder) p += '**';
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '*' && p[i + 1] === '*') {
      if (p[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 2;
      } else {
        re += '.*';
        i += 1;
      }
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  const prefix = anyFolder ? '(?:.*/)?' : '';
  return new RegExp(`^${prefix}${re}(?:/.*)?$`);
}

/** The changed paths a one-way-door pattern matches: `[{ path, pattern }]`. */
function matchOneWayPaths(changedPaths, patterns) {
  const compiled = patterns.map((pattern) => ({ pattern, re: globToRegExp(pattern) }));
  const hits = [];
  for (const file of changedPaths || []) {
    const hit = compiled.find((c) => c.re.test(file));
    if (hit) hits.push({ path: file, pattern: hit.pattern });
  }
  return hits;
}

/**
 * `/accept <id> <reason>`, `/two-way <reason>` and `/verified <what ran>`
 * lines in PR comments.
 * Only a code owner's command in a comment nobody edited counts (the
 * comment rule in untrusted.js), and a command without a reason doesn't;
 * everything ignored is returned with why, so the summary can list it.
 * `comment` and `said` are the comment's ID and the line as its author wrote
 * it, for the author's own records: neither is cleaned, so never post them.
 * Comments come oldest first. The latest of each command wins.
 */
function parseOverrides(comments, owners) {
  const accepts = new Map();
  let twoWay = null;
  let verified = null;
  const ignored = [];
  for (const c of comments) {
    const login = loginOf(c) || 'an unknown author';
    const at = c.createdAt;
    const from = (said) => ({ comment: c.id, said });
    const untrusted = distrust(c, { type: 'User', logins: owners });
    for (const line of String(c.body || '').split(/\r?\n/)) {
      const text = line.trim();
      const accept = text.match(/^\/accept(?:\s+(\S+))?(?:\s+(.*))?$/i);
      const other = text.match(/^\/(two-way|verified)(?:\s+(.*))?$/i);
      if (!accept && !other) continue;
      const command = accept ? '/accept' : `/${other[1].toLowerCase()}`;
      const reason = cleanText(accept ? accept[2] : other[2], REASON_LIMIT);
      if (untrusted) {
        const why = untrusted === 'edited' ? 'the comment was edited after it was posted; post the command in a new comment' : 'not a code owner';
        ignored.push({ author: login, command, why });
        continue;
      }
      if (accept) {
        const id = (accept[1] || '').toUpperCase();
        if (!/^F[1-9]\d*$/.test(id)) {
          ignored.push({ author: login, command, why: 'needs a finding ID (F1, F2, …)' });
          continue;
        }
        if (!reason) {
          ignored.push({ author: login, command, why: `needs a reason after ${id}` });
          continue;
        }
        accepts.set(id, { id, author: login, reason, at, ...from(text) });
      } else if (!reason) {
        ignored.push({ author: login, command, why: command === '/verified' ? 'needs what ran' : 'needs a reason' });
      } else if (command === '/verified') {
        verified = { author: login, ran: reason, at, ...from(text) };
      } else {
        twoWay = { author: login, reason, at, ...from(text) };
      }
    }
  }
  return { accepts, twoWay, verified, ignored };
}

/** When each command that counts was posted. */
function commandTimes({ accepts, twoWay, verified }) {
  return [...accepts.values(), twoWay, verified].filter(Boolean).map((c) => c.at);
}

/** The last round posted before a comment, or null. */
function roundBefore(rounds, at) {
  return rounds.filter((r) => r.created_at < at).pop() || null;
}

/**
 * Only the overrides that still fit what their author had seen. An
 * `/accept` answers a finding the round before it listed as open, at the
 * grade it had there; a `/two-way` answers the one-way-door sources that
 * round listed. What a later round raised or added needs a new comment.
 * `findings` are this round's, after first grades; `doorKeys` this round's
 * oneWayDoor().keys. Returns `{ accepts, twoWay, ignored }`.
 */
function bindOverrides({ accepts, twoWay }, rounds, { findings, doorKeys }) {
  const ignored = [];
  const kept = new Map();
  for (const [id, a] of accepts) {
    const drop = (why) => ignored.push({ author: a.author, command: `/accept ${id}`, why });
    const round = roundBefore(rounds, a.at);
    const seen = round && round.findings.find((f) => f.id === id && f.status !== 'resolved');
    const now = findings.find((f) => f.id === id);
    if (!seen) drop(`no review round had listed ${id} as open when this was posted`);
    else if (now && RANK[now.severity] > RANK[seen.severity]) drop(`${id} was ${seen.severity} when this was posted and is ${now.severity} now; accept it again if that's still right`);
    else if (now && now.perf_regression && !seen.perf_regression) drop(`${id} was marked a serious performance regression after this was posted; accept it again if that's still right`);
    else kept.set(id, a);
  }
  let door = twoWay;
  if (twoWay) {
    const round = roundBefore(rounds, twoWay.at);
    const seen = new Set((round && round.door) || []);
    const added = doorKeys.filter((k) => !seen.has(k)).map((k) => k.split(':')[0]);
    if (added.length) {
      door = null;
      ignored.push({
        author: twoWay.author,
        command: '/two-way',
        why: round ? `the one-way door changed after this was posted (${added.join(', ')}); post it again if that's still right` : 'no review round had shown the one-way door when this was posted',
      });
    }
  }
  return { accepts: kept, twoWay: door, ignored };
}

/**
 * A code owner's `/verified`, if it still covers this commit: the commit of
 * the round before it, plus any later push that changed no workflow file.
 * `changedSince` maps each earlier round's commit to the paths changed from
 * it to this one, or to null when git no longer has it (a rebase). Returns
 * `{ verified, ignored }`.
 */
function bindVerified(verified, rounds, { headSha, changedSince, workflowsChanged }) {
  if (!verified) return { verified: null, ignored: [] };
  const drop = (why) => ({ verified: null, ignored: [{ author: verified.author, command: '/verified', why }] });
  if (!workflowsChanged) return drop('it confirms a workflow change, and this PR has none');
  const round = roundBefore(rounds, verified.at);
  if (!round) return drop('no review round had been posted, so it names no commit');
  if (round.head_sha === headSha) return { verified, ignored: [] };
  const since = changedSince[round.head_sha];
  if (!since) return drop(`the commit it was posted on (${codeSpan(round.head_sha.slice(0, 7))}) is no longer on the branch`);
  if (since.some(isWorkflowPath)) return drop('a later push changed a workflow; check the new run and post it again');
  return { verified, ignored: [] };
}

/**
 * The one-way-door call: one-way when any source says so (a REVIEW.md
 * path match, the reviewer's report, the author's data in the PR body); none
 * of them can say two-way. The report and the author's data name the call
 * alike: `one_way_door`, with `one_way_reason`. Only a code owner's
 * `/two-way <reason>` overrides it, and it is recorded.
 * `changedPaths` and `reviewMd` have no default, so a failed lookup throws
 * instead of matching no path; a repo with no REVIEW.md passes `''`. Each
 * source's `detail` is a list of lines to show. `keys` names what each source
 * said, for bindOverrides(): a hash of the matched paths or of the author's
 * reason, so the round's state can hold them, and the reviewed commit for the
 * reviewer, who words the same reason differently each time.
 */
function oneWayDoor({ changedPaths, reviewMd, reviewer, author, headSha = '', twoWay = null } = {}) {
  if (!Array.isArray(changedPaths)) throw new Error(`changedPaths must be a list of paths, got ${JSON.stringify(changedPaths)}`);
  if (typeof reviewMd !== 'string') throw new Error(`reviewMd must be REVIEW.md's text ('' when the repo has none), got ${JSON.stringify(reviewMd)}`);
  for (const [name, said] of [['reviewer', reviewer], ['author', author]]) {
    if (!said || typeof said !== 'object') throw new Error(`${name} must be the ${name}'s data ({} when there is none), got ${JSON.stringify(said)}`);
  }
  const sources = [];
  const claim = (source, said) => {
    if (said.one_way_door === true) sources.push({ source, detail: [cleanText(said.one_way_reason, REASON_LIMIT) || 'no reason given'] });
  };
  claim('reviewer', reviewer);
  claim('author', author);
  const hits = matchOneWayPaths(changedPaths, parseOneWayPaths(reviewMd));
  if (hits.length) {
    const patterns = [...new Set(hits.map((h) => h.pattern))];
    sources.push({ source: 'paths', detail: patterns.map((pattern) => {
      const of = hits.filter((h) => h.pattern === pattern);
      return of.length === 1 ? `${codeSpan(of[0].path)} matches ${codeSpan(pattern)}` : `${of.length} files match ${codeSpan(pattern)}`;
    }) });
  }
  const flagged = sources.length > 0;
  const hash = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const said = {
    paths: () => hash(hits.map((h) => h.path).sort()),
    author: () => hash(author.one_way_reason || '').slice(0, 16),
    reviewer: () => headSha.slice(0, 16),
  };
  return {
    one_way: flagged && !twoWay,
    flagged,
    sources,
    keys: sources.map((s) => `${s.source}:${said[s.source]()}`),
    override: flagged && twoWay ? twoWay : null,
  };
}

/** A file GitHub Actions runs: no local check covers it, only a real run. */
function isWorkflowPath(file) {
  return /^\.github\/(?:workflows|actions)\/|(?:^|\/)action\.ya?ml$/.test(file);
}

function worst(findings) {
  return findings.reduce((acc, f) => (acc === null || RANK[f.severity] > RANK[acc] ? f.severity : acc), null);
}

/**
 * The risk level. `findings` are the round's findings after first grades
 * (`{ id, status, severity, perf_regression }`); `accepted` the IDs a code
 * owner accepted.
 * `tests` is the check job's result, `runtime` the runtime verification
 * result with `runtimeWhy` saying what is missing, `behaviorChanged` false
 * for a docs-only diff, `oneWay` from oneWayDoor().
 * Only `accepted` (none), `runtimeWhy` (nothing) and `behaviorChanged`
 * (true) have defaults, and none grades lower when left out. Every other input the caller failed to
 * look up throws, instead of grading the PR as if all were well.
 */
function computeRisk({
  findings,
  accepted = [],
  tests,
  runtime,
  runtimeWhy = '',
  behaviorChanged = true,
  oneWay,
} = {}) {
  if (!Array.isArray(findings)) throw new Error(`findings must be a list (empty when there are none), got ${JSON.stringify(findings)}`);
  if (!TESTS.includes(tests)) throw new Error(`tests must be one of ${TESTS.join(', ')}, got ${JSON.stringify(tests)}`);
  if (!RUNTIME.includes(runtime)) throw new Error(`runtime must be one of ${RUNTIME.join(', ')}, got ${JSON.stringify(runtime)}`);
  if (!oneWay || typeof oneWay.one_way !== 'boolean') throw new Error(`oneWay must be oneWayDoor()'s result, got ${JSON.stringify(oneWay)}`);
  const acceptedSet = new Set([...accepted].map((id) => String(id).toUpperCase()));
  const introduced = findings.filter((f) => f.status === 'introduced');
  for (const f of introduced) {
    if (!(f.severity in RANK)) throw new Error(`finding ${f.id}: unknown severity ${JSON.stringify(f.severity)}`);
  }
  const open = introduced.filter((f) => !acceptedSet.has(String(f.id).toUpperCase()));
  const acceptedFindings = introduced.filter((f) => acceptedSet.has(String(f.id).toUpperCase()));
  const openWorst = worst(open);
  const acceptedWorst = worst(acceptedFindings);
  const door = oneWay && oneWay.one_way === true;

  const gaps = [];
  if (tests === 'NOT RUN') gaps.push('Tests NOT RUN');
  if (runtime === 'NOT RUN' && behaviorChanged) gaps.push(`Runtime verification NOT RUN while behavior changed${runtimeWhy ? `: ${runtimeWhy}` : ''}`);

  const raises = [];
  const raise = (to, reason, qualifier) => raises.push({ to, reason, qualifiers: qualifier ? qualifier.split(',') : [] });

  if (tests === 'FAIL') raise('CRITICAL', 'tests fail', 'failing');
  if (openWorst === 'CRITICAL') raise('CRITICAL', 'an open introduced CRITICAL finding', 'findings');
  if (open.some((f) => f.perf_regression)) raise('CRITICAL', 'an open serious performance regression', 'findings');
  if (door && openWorst && RANK[openWorst] >= RANK.MEDIUM) raise('CRITICAL', `a one-way door with an open introduced ${openWorst} finding`, 'one-way,findings');
  if (door && gaps.length) raise('CRITICAL', `a one-way door with a gap (${gaps.join('; ')})`, 'one-way,unverified');
  if (door) raise('HIGH', 'a one-way door', 'one-way');
  for (const gap of gaps) raise('HIGH', gap, 'unverified');
  if (openWorst === 'HIGH') raise('HIGH', 'an open introduced HIGH finding', 'findings');
  if (acceptedWorst && RANK[acceptedWorst] >= RANK.HIGH) raise('HIGH', `an accepted (disputed) ${acceptedWorst} finding`, 'findings');
  if (openWorst === 'MEDIUM' || acceptedWorst === 'MEDIUM') raise('MEDIUM', 'an open introduced MEDIUM finding', 'findings');

  const level = raises.reduce((acc, r) => (RANK[r.to] > RANK[acc] ? r.to : acc), 'LOW');
  const atLevel = raises.filter((r) => r.to === level);
  const qualifiers = new Set(atLevel.flatMap((r) => r.qualifiers));
  const q = ['one-way', 'failing', 'findings', 'unverified'].filter((x) => qualifiers.has(x));
  return {
    level,
    label: q.length ? `${level} (${q.join(', ')})` : level,
    reasons: atLevel.map((r) => r.reason),
    gaps,
  };
}

module.exports = {
  SEVERITIES,
  RANK,
  TESTS,
  RUNTIME,
  CODEOWNERS_PATHS,
  parseCodeowners,
  parseOneWayPaths,
  globToRegExp,
  matchOneWayPaths,
  parseOverrides,
  commandTimes,
  bindOverrides,
  bindVerified,
  isWorkflowPath,
  oneWayDoor,
  computeRisk,
};
