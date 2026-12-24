'use strict';

/**
 * The reviewer's report (ci/reviewer.md) as data: every field checked, and
 * the findings checked against the diff. The one copy of these rules. The
 * errors go back to the reviewer, so each says what to change; they quote the
 * report, so they never go in a public log.
 */

const path = require('node:path');
const { execFileSync } = require('node:child_process');

const risk = require('./risk');

const { RANK } = risk;

const SEVERITIES = [...risk.SEVERITIES].reverse();
// Not "reproduced": the reviewer runs no code.
const EVIDENCE = ['traced', 'inferred'];
const STATUSES = ['introduced', 'existing', 'resolved'];
const KINDS = ['review', 're-review'];
const CALLS = ['contained', 'not contained'];
const CALL_TESTS = ['scope', 'contract', 'size'];
const STYLE_CAP = 5;
const ID_RE = /^F[1-9]\d*$/;
const SHA_RE = /^[0-9a-f]{7,40}$/i;

const REPORT_KEYS = new Set(['kind', 'range', 'merge_base', 'files_reviewed', 'one_way_door', 'one_way_reason', 'findings', 'gaps']);
// What every open finding says, beside `what`.
const OPEN_TEXT = ['impact', 'consequence', 'blast_radius', 'trigger', 'fix'];
const TEXT = [...OPEN_TEXT, 'failure', 'call_reason', 'disputed'];
// All the reviewer's prose in a finding: what a comment must clean first.
const FINDING_TEXT = ['what', ...TEXT];
const FLAGS = ['security', 'steering', 'harness', 'style'];
const INTRODUCED_ONLY = ['call', 'call_test', 'call_reason', 'disputed'];
const FINDING_KEYS = new Set([
  'id', 'status', 'severity', 'file', 'line', 'what', 'evidence', 'reversible', 'perf_regression', 'call', 'call_test', 'fix_commit', ...TEXT, ...FLAGS,
]);

const given = (v) => v !== undefined && v !== null;
const lower = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : v);
const shown = (v) => (v === undefined ? 'nothing' : JSON.stringify(v));

/**
 * A location as the repo-relative path and line the scripts compare. A `./`
 * prefix and the repo root are dropped, `path:LINE` in `file` is split off
 * (it must agree with `line` when both are given), and a `:COL` after the
 * line is dropped. A line that can't be read, a range that runs backwards
 * and a `file` line that disagrees with `line` come back as `invalid:…`.
 */
function normalizeLocation(file, line, repoRoot) {
  let f = file === undefined || file === null ? null : String(file).trim().replace(/^`|`$/g, '');
  let l = line === undefined || line === null || line === '' ? null : String(line).trim();
  if (f === '') f = null;
  const readLine = (text) => {
    const m = text.match(/^(\d+)(?:\s*-\s*(\d+))?(?::\d+)?$/);
    if (!m || (m[2] && Number(m[2]) < Number(m[1]))) return `invalid:${text}`;
    return m[2] ? `${m[1]}-${m[2]}` : m[1];
  };
  if (l !== null) l = readLine(l);
  if (f) {
    const m = f.match(/^(.*?):(\d+(?:-\d+)?)(?::\d+)?$/);
    if (m) {
      const inFile = readLine(m[2]);
      f = m[1];
      if (l === null) l = inFile;
      else if (inFile !== l) l = `invalid:${line} (file says :${m[2]})`;
    }
  }
  if (f) {
    f = f.replace(/^(?:\.\/)+/, '');
    if (path.isAbsolute(f) && repoRoot) {
      const root = repoRoot.replace(/\/+$/, '') + '/';
      if (f.startsWith(root)) f = f.slice(root.length);
    }
  }
  return { file: f, line: l };
}

/** One finding, normalized, with `fail` called for each thing wrong with it. */
function readFinding(raw, repoRoot, fail) {
  for (const key of Object.keys(raw)) if (!FINDING_KEYS.has(key)) fail(`unknown field "${key}"`);
  const f = { ...raw, id: typeof raw.id === 'string' ? raw.id.trim().toUpperCase() : raw.id, status: lower(raw.status) };
  f.severity = typeof raw.severity === 'string' ? raw.severity.trim().toUpperCase() : raw.severity;
  if (typeof f.id !== 'string' || !ID_RE.test(f.id)) fail(`"id" must be "F<n>" (F1, F2, ...), got ${shown(raw.id)}`);
  if (!STATUSES.includes(f.status)) fail(`"status" must be one of ${STATUSES.join(', ')}, got ${shown(raw.status)}`);
  if (!SEVERITIES.includes(f.severity)) fail(`"severity" must be one of ${SEVERITIES.join(', ')}, got ${shown(raw.severity)}`);
  const introduced = f.status === 'introduced';
  const open = introduced || f.status === 'existing';
  const high = RANK[f.severity] >= RANK.HIGH;

  for (const key of FLAGS) {
    if (given(raw[key]) && typeof raw[key] !== 'boolean') fail(`"${key}" must be true or false`);
    f[key] = raw[key] === true;
  }
  if (f.steering && !f.security) fail('steering text is a security finding, but "security" is false');
  if (f.steering && RANK[f.severity] < RANK.MEDIUM) fail(`steering text is at least MEDIUM, but this one is ${f.severity}`);
  if (f.style && f.severity !== 'LOW') fail(`a style finding is LOW, but this one is ${f.severity}`);

  if (given(raw.file) && typeof raw.file !== 'string') fail('"file" must be a string or null');
  if (given(raw.line) && typeof raw.line !== 'string' && !Number.isInteger(raw.line)) fail('"line" must be a number, "a-b" range or null');
  Object.assign(f, normalizeLocation(raw.file, raw.line, repoRoot));
  if (f.line && f.line.startsWith('invalid:')) {
    fail(`"line" must be a line number or a "start-end" range with start ≤ end, matching any :LINE in "file"; got line ${shown(raw.line)}, file ${shown(raw.file)}`);
    f.line = null;
  }
  if (f.line && !f.file) fail('"line" is set but "file" is not');
  if (f.file && path.isAbsolute(f.file)) fail(`"file" must be repo-relative (src/api.py), not an absolute path: ${f.file}`);

  if (typeof raw.what !== 'string' || !raw.what.trim()) fail('"what" (what is wrong) must be a non-empty string');
  for (const key of TEXT) {
    if (given(raw[key]) && typeof raw[key] !== 'string') fail(`"${key}" must be a string`);
    f[key] = typeof raw[key] === 'string' && raw[key].trim() ? raw[key].trim() : null;
  }
  f.evidence = given(raw.evidence) ? lower(raw.evidence) : null;
  if (given(raw.reversible) && typeof raw.reversible !== 'boolean') fail('"reversible" must be true or false');
  f.reversible = typeof raw.reversible === 'boolean' ? raw.reversible : null;
  if (open) {
    const missing = OPEN_TEXT.filter((key) => !f[key]);
    if (missing.length) fail(`an open finding says ${missing.map((k) => `"${k}"`).join(', ')}: ${missing.length === 1 ? 'it is' : 'they are'} missing or empty`);
    if (f.reversible === null) fail('an open finding says whether its harm is "reversible" (true or false)');
  }
  if ((open || f.evidence !== null) && !EVIDENCE.includes(f.evidence)) fail(`"evidence" must be one of ${EVIDENCE.join(', ')} (this review runs no code), got ${shown(raw.evidence)}`);

  // The call that makes the PR CRITICAL sits on the finding it is about, and
  // every finding that could carry it must make it: one left out must not
  // read as no regression.
  if (given(raw.perf_regression) && typeof raw.perf_regression !== 'boolean') fail('"perf_regression" must be true or false');
  else if (introduced && high && !given(raw.perf_regression)) fail(`an introduced ${f.severity} finding says whether it is a serious "perf_regression" (true or false)`);
  else if (raw.perf_regression && f.status === 'existing') fail('"perf_regression" is for a regression the diff introduces, but this finding is existing');
  else if (raw.perf_regression && !high) fail(`a serious performance regression is HIGH or CRITICAL, but this one is ${f.severity}`);
  f.perf_regression = raw.perf_regression === true;

  if (introduced) {
    f.call = given(raw.call) ? lower(raw.call) : null;
    if (f.call !== null && !CALLS.includes(f.call)) fail(`"call" must be "contained" or "not contained", got ${shown(raw.call)}`);
    if (f.call === null && !high) fail(`an introduced ${f.severity} needs "call": "contained" or "not contained" (with "call_test" and "call_reason")`);
    if (f.call === 'not contained') {
      f.call_test = lower(raw.call_test);
      if (!CALL_TESTS.includes(f.call_test)) fail(`"not contained" needs "call_test": one of ${CALL_TESTS.join(', ')}, got ${shown(raw.call_test)}`);
      if (!f.call_reason) fail('"not contained" needs a "call_reason"');
    } else if (given(raw.call_test)) fail('"call_test" goes only with "call": "not contained"');
  } else {
    for (const key of INTRODUCED_ONLY) if (given(raw[key])) fail(`"${key}" goes only on an introduced finding (this one is ${f.status})`);
  }
  if (f.status === 'resolved') {
    if (typeof raw.fix_commit !== 'string' || !SHA_RE.test(raw.fix_commit.trim())) {
      fail(`a resolved finding needs "fix_commit": the SHA of the commit that fixed it (7-40 hex digits), got ${shown(raw.fix_commit)}`);
    } else f.fix_commit = lower(raw.fix_commit);
  } else if (given(raw.fix_commit)) fail('"fix_commit" goes only on a resolved finding');
  return f;
}

/**
 * Check a report's fields and return `{ report, errors }`, the report
 * normalized: flags defaulted, locations repo-relative, IDs upper-case.
 * `repoRoot` makes absolute paths under it relative.
 */
function validateReport(obj, { repoRoot } = {}) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { report: null, errors: ['report must be a JSON object'] };
  const errors = [];
  for (const key of Object.keys(obj)) if (!REPORT_KEYS.has(key)) errors.push(`unknown top-level field "${key}"`);
  const kind = obj.kind === undefined ? 'review' : obj.kind;
  if (!KINDS.includes(kind)) errors.push(`"kind" must be one of ${KINDS.join(', ')}, got ${shown(obj.kind)}`);
  // The one-way-door call is required: a report that leaves it out must not
  // read as two-way.
  if (typeof obj.one_way_door !== 'boolean') errors.push(`"one_way_door" must be true or false, got ${shown(obj.one_way_door)}`);
  if (given(obj.one_way_reason) && typeof obj.one_way_reason !== 'string') errors.push('"one_way_reason" must be a string');
  const reason = typeof obj.one_way_reason === 'string' ? obj.one_way_reason.trim() || null : null;
  if (obj.one_way_door === true && !reason) errors.push('"one_way_door" is true, so "one_way_reason" must say why');

  const findings = [];
  const ids = new Map();
  if (!Array.isArray(obj.findings)) errors.push('"findings" must be an array ([] when there are none)');
  else {
    obj.findings.forEach((raw, i) => {
      const where = `findings[${i}]${raw && typeof raw.id === 'string' ? ` (${raw.id})` : ''}`;
      const fail = (message) => errors.push(`${where}: ${message}`);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return void fail('must be an object');
      const f = readFinding(raw, repoRoot, fail);
      if (typeof f.id === 'string' && ids.has(f.id)) fail(`${f.id} is already the ID of findings[${ids.get(f.id)}]; IDs are unique within a report`);
      else ids.set(f.id, i);
      findings.push(f);
    });
  }
  const style = findings.filter((f) => f.style && f.status !== 'resolved').length;
  if (style > STYLE_CAP) errors.push(`${style} style findings, but the cap is ${STYLE_CAP}: keep the ${STYLE_CAP} that matter most and drop the rest`);

  const gaps = [];
  if (given(obj.gaps) && !Array.isArray(obj.gaps)) errors.push('"gaps" must be an array');
  else {
    (obj.gaps || []).forEach((g, i) => {
      if (typeof g !== 'string') errors.push(`gaps[${i}]: must be a string`);
      else if (g.trim() && !/^none\.?$/i.test(g.trim())) gaps.push(g.trim());
    });
  }
  return {
    report: {
      kind,
      range: typeof obj.range === 'string' ? obj.range : null,
      one_way_door: obj.one_way_door === true,
      one_way_reason: reason,
      findings,
      gaps,
    },
    errors,
  };
}

/**
 * Changed line ranges per file in the new side of unified `git diff` output:
 * Map<path, [[start, end], ...]>. A pure deletion changes no line there.
 * Context lines are counted and skipped, so output wider than `-U0` reads
 * the same.
 */
function parseChangedLines(diffOutput) {
  const changed = new Map();
  let file = null;
  let oldLeft = 0;
  let newLeft = 0;
  let at = 0;
  for (const line of String(diffOutput).split('\n')) {
    if (oldLeft > 0 || newLeft > 0) {
      if (line[0] === '-') {
        oldLeft--;
      } else if (line[0] === '+') {
        newLeft--;
        if (file) {
          const ranges = changed.get(file);
          const last = ranges[ranges.length - 1];
          if (last && last[1] === at - 1) last[1] = at;
          else ranges.push([at, at]);
        }
        at++;
      } else if (line[0] === ' ' || line === '') {
        oldLeft--;
        newLeft--;
        at++;
      }
      continue;
    }
    if (line.startsWith('+++ ')) {
      const name = line.slice(4).replace(/\t$/, '');
      file = name === '/dev/null' ? null : name.replace(/^b\//, '');
      if (file && !changed.has(file)) changed.set(file, []);
      continue;
    }
    const hunk = line.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hunk) {
      oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1]);
      newLeft = hunk[3] === undefined ? 1 : Number(hunk[3]);
      at = Number(hunk[2]);
    }
  }
  return changed;
}

/** The repo root of `dir` (default: the working directory). */
function repoRootOf(dir) {
  return execFileSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: dir || process.cwd(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** Changed lines of `<base>...<head>` in the repo at `repoRoot`. */
function getChangedLines(repoRoot, base, head = 'HEAD') {
  const out = execFileSync(
    'git',
    [
      '-c', 'core.quotePath=false', 'diff', '-U0', '--inter-hunk-context=0', '-M', '--src-prefix=a/', '--dst-prefix=b/',
      // --text: a file the branch's own .gitattributes calls binary has lines too.
      '--no-color', '--no-ext-diff', '--no-textconv', '--text', '--ignore-submodules=none', '--end-of-options', `${base}...${head}`,
    ],
    { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 }
  );
  return parseChangedLines(out);
}

/**
 * An existing finding on a line the branch changed is introduced. One that
 * names a changed file and no line cannot be placed, so it needs its line.
 */
function checkExistingOnChangedLines(report, changedLines) {
  const errors = [];
  for (const f of report.findings) {
    if (f.status !== 'existing' || !f.file) continue;
    const ranges = changedLines.get(f.file) || [];
    if (ranges.length === 0) continue;
    if (!f.line) {
      errors.push(`${f.id}: ${f.file} is a file this branch changed and the existing finding has no "line", so it can't be checked against the changed lines`);
      continue;
    }
    const [from, to = from] = f.line.split('-').map(Number);
    if (ranges.some(([a, b]) => a <= to && from <= b)) {
      errors.push(`${f.id}: ${f.file}:${f.line} is on a line this branch changed, and a finding on a changed line is never existing`);
    }
  }
  return errors;
}

/** The full SHAs of the commits in `<base>..<head>`, the branch's own commits. */
function getBranchCommits(repoRoot, base, head = 'HEAD') {
  const out = execFileSync('git', ['rev-list', '--end-of-options', `${base}..${head}`], {
    cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024,
  });
  return out.split('\n').filter(Boolean);
}

/** Errors for each resolved finding whose `fix_commit` is not one of the branch's commits. */
function checkFixCommits(report, branchCommits) {
  const errors = [];
  for (const f of report.findings) {
    if (f.status !== 'resolved' || typeof f.fix_commit !== 'string') continue;
    const sha = f.fix_commit.toLowerCase();
    const hits = branchCommits.filter((c) => c.startsWith(sha));
    if (hits.length !== 1) {
      errors.push(`${f.id}: "fix_commit" ${f.fix_commit} ${hits.length ? 'matches more than one commit' : 'is not a commit on this branch'}; a finding is resolved only by a commit in the reviewed range`);
    }
  }
  return errors;
}

/** Everything wrong with a report: its fields, and its findings against the diff `<base>...<head>` of the repo at `repoRoot`. */
function checkReport(obj, { repoRoot, base, head = 'HEAD' }) {
  const { report, errors } = validateReport(obj, { repoRoot });
  if (!report) return errors;
  // The whole diff, binaries as text: read only when a finding needs it.
  const placed = report.findings.some((f) => f.status === 'existing' && f.file);
  return [
    ...errors,
    ...(placed ? checkExistingOnChangedLines(report, getChangedLines(repoRoot, base, head)) : []),
    ...checkFixCommits(report, getBranchCommits(repoRoot, base, head)),
  ];
}

module.exports = { FINDING_TEXT, validateReport, parseChangedLines, checkExistingOnChangedLines, checkFixCommits, checkReport, repoRootOf };
