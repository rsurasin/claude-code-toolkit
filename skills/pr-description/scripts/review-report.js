#!/usr/bin/env node
'use strict';

/**
 * The `code-reviewer` report as data (schema `code-review/v1`): parse it out
 * of the reviewer's reply, check it against the rules in
 * agents/code-reviewer.md, derive what the reviewer no longer writes
 * (Verdict, Fix loop, each finding's call, Gate Verdicts), carry the first
 * grade of every finding across a run's reports by ID, and render the
 * markdown report. The one copy of these rules: commit-push-pr ship and
 * release mode and render-pr-body.js all go through this module.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { SEVERITIES, SEVERITY_RANK, BUILTIN_DIMENSIONS } = require('./verify-risk-level');

const SCHEMA = 'code-review/v1';
// v2 is the CI review report (ci/reviewer.md): every open finding says its
// impact, consequence, blast radius, trigger, evidence and reversibility,
// an introduced HIGH or CRITICAL one says whether it is a serious
// performance regression, the report makes a one-way-door call, and only
// code-reviewer is a source.
const SCHEMA_V2 = 'code-review/v2';
const SCHEMAS = [SCHEMA, SCHEMA_V2];
const EVIDENCE = ['reproduced', 'traced', 'inferred'];
const STYLE_CAP = 5;
const V2_REPORT_KEYS = new Set(['one_way_door', 'one_way_reason']);
const V2_FINDING_KEYS = new Set(['impact', 'consequence', 'blast_radius', 'trigger', 'evidence', 'reversible', 'style', 'perf_regression']);
const V2_TEXT_FIELDS = ['impact', 'consequence', 'blast_radius', 'trigger', 'fix'];
const STATUSES = ['introduced', 'existing', 'resolved'];
const KINDS = ['review', 're-review', 'closing-review'];
const REVIEW_SOURCES = ['code-reviewer', '/code-review', '/security-review'];
const CALL_TESTS = ['scope', 'contract', 'size'];
const DROP_REASONS = ['cant-happen', 'merged', 'style'];
const ID_RE = /^F[1-9]\d*$/;
const SHA_RE = /^[0-9a-f]{7,40}$/i;

const REPORT_KEYS = new Set(['schema', 'kind', 'range', 'merge_base', 'files_reviewed', 'findings', 'dropped', 'gaps']);
const DROPPED_KEYS = new Set(['source', 'candidate', 'reason', 'detail', 'merged_into']);
const FINDING_KEYS = new Set([
  'id', 'status', 'severity', 'security', 'steering', 'harness', 'sources', 'file', 'line',
  'what', 'failure', 'fix', 'call', 'call_test', 'call_reason', 'fix_commit', 'disputed',
  'blame', 'cleanup_commit',
]);

/**
 * The report object in `text`: the whole text as JSON, or else the last
 * fenced ```json block that parses to an object with `findings`. A reply may
 * carry prose around the block.
 */
function extractReport(text) {
  const raw = String(text || '').trim();
  if (!raw) throw new Error('empty report: expected the code-review/v1 JSON the reviewer wrote (or a reply ending in one ```json block)');
  if (raw.startsWith('{')) {
    try {
      return JSON.parse(raw);
    } catch (err) {
      throw new Error(`report is not valid JSON: ${err.message}`);
    }
  }
  const blocks = [...raw.matchAll(/^[ \t]*(`{3,}|~{3,})[ \t]*json[^\n]*\n([\s\S]*?)^[ \t]*\1[ \t]*$/gim)];
  let lastError = null;
  for (let i = blocks.length - 1; i >= 0; i--) {
    try {
      const obj = JSON.parse(blocks[i][2]);
      if (obj && typeof obj === 'object' && Array.isArray(obj.findings)) return obj;
      lastError = 'the ```json block has no "findings" array';
    } catch (err) {
      lastError = `the \`\`\`json block is not valid JSON: ${err.message}`;
    }
  }
  throw new Error(
    lastError || 'no ```json block found: the report must be the code-review/v1 JSON, or a reply ending in one ```json block'
  );
}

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

/**
 * Check one report's fields and return `{ report, errors }`, the report
 * normalized: booleans defaulted, locations repo-relative, IDs upper-case.
 * `options.repoRoot` makes absolute paths under it relative;
 * `options.codeReviewCandidates` is the number of candidates the built-in
 * /code-review reported, each of which must be a finding or a Dropped entry.
 */
function validateReport(obj, options = {}) {
  const errors = [];
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { report: null, errors: ['report must be a JSON object'] };
  }
  if (obj.schema !== undefined && !SCHEMAS.includes(obj.schema)) {
    errors.push(`"schema" is "${obj.schema}", expected one of ${SCHEMAS.join(', ')}`);
  }
  const v2 = obj.schema === SCHEMA_V2;
  const sourcesAllowed = v2 ? ['code-reviewer'] : REVIEW_SOURCES;
  const kind = obj.kind === undefined ? 'review' : obj.kind;
  if (!KINDS.includes(kind)) errors.push(`"kind" must be one of ${KINDS.join(', ')}, got ${JSON.stringify(obj.kind)}`);
  if (!Array.isArray(obj.findings)) errors.push('"findings" must be an array ([] when there are none)');
  for (const key of ['dropped', 'gaps']) {
    if (obj[key] !== undefined && !Array.isArray(obj[key])) errors.push(`"${key}" must be an array`);
  }
  for (const key of Object.keys(obj)) {
    if (!REPORT_KEYS.has(key) && !(v2 && V2_REPORT_KEYS.has(key))) errors.push(`unknown top-level field "${key}"`);
  }
  // v2's one-way-door call is required: a report that leaves it out must not
  // read as two-way. A `true` call needs a reason.
  const oneWayDoor = obj.one_way_door === true;
  let oneWayReason = null;
  if (v2) {
    if (typeof obj.one_way_door !== 'boolean') {
      errors.push(`"one_way_door" must be true or false, got ${obj.one_way_door === undefined ? 'nothing' : JSON.stringify(obj.one_way_door)}`);
    }
    if (obj.one_way_reason !== undefined && obj.one_way_reason !== null && typeof obj.one_way_reason !== 'string') {
      errors.push('"one_way_reason" must be a string');
    } else if (typeof obj.one_way_reason === 'string' && obj.one_way_reason.trim()) oneWayReason = obj.one_way_reason.trim();
    if (oneWayDoor && !oneWayReason) errors.push('"one_way_door" is true, so "one_way_reason" must say why');
  }

  const findings = [];
  const ids = new Map();
  (Array.isArray(obj.findings) ? obj.findings : []).forEach((raw, i) => {
    const where = `findings[${i}]${raw && typeof raw.id === 'string' ? ` (${raw.id})` : ''}`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(`${where}: must be an object`);
      return;
    }
    for (const key of Object.keys(raw)) {
      if (!FINDING_KEYS.has(key) && !(v2 && V2_FINDING_KEYS.has(key))) errors.push(`${where}: unknown field "${key}"`);
    }
    const f = { ...raw };
    if (v2 && (raw.sources === undefined || raw.sources === null)) f.sources = ['code-reviewer'];
    f.id = typeof raw.id === 'string' ? raw.id.trim().toUpperCase() : raw.id;
    if (typeof f.id !== 'string' || !ID_RE.test(f.id)) {
      errors.push(`${where}: "id" must be "F<n>" (F1, F2, ...), got ${JSON.stringify(raw.id)}`);
    } else if (ids.has(f.id)) {
      errors.push(`${where}: ${f.id} is already the ID of findings[${ids.get(f.id)}]; IDs are unique within a report`);
    } else ids.set(f.id, i);
    f.status = typeof raw.status === 'string' ? raw.status.trim().toLowerCase() : raw.status;
    if (!STATUSES.includes(f.status)) {
      errors.push(`${where}: "status" must be one of ${STATUSES.join(', ')}, got ${JSON.stringify(raw.status)}`);
    }
    f.severity = typeof raw.severity === 'string' ? raw.severity.trim().toUpperCase() : raw.severity;
    if (!SEVERITIES.includes(f.severity)) {
      errors.push(`${where}: "severity" must be one of ${SEVERITIES.join(', ')}, got ${JSON.stringify(raw.severity)}`);
    }
    for (const key of ['security', 'steering', 'harness']) {
      if (raw[key] === undefined || raw[key] === null) f[key] = false;
      else if (typeof raw[key] !== 'boolean') errors.push(`${where}: "${key}" must be true or false`);
    }
    if (v2 && (raw.sources === undefined || raw.sources === null)) {
      // v2 has one source; it may be left out.
    } else if (!Array.isArray(raw.sources) || raw.sources.length === 0) {
      errors.push(`${where}: "sources" must be a non-empty array of ${sourcesAllowed.join(', ')}`);
      f.sources = [];
    } else {
      f.sources = raw.sources.map((s) => String(s).trim());
      for (const s of f.sources) {
        if (!sourcesAllowed.includes(s)) errors.push(`${where}: unknown source "${s}" (expected ${sourcesAllowed.join(', ')})`);
      }
      if (new Set(f.sources).size !== f.sources.length) errors.push(`${where}: a source is listed twice`);
    }
    if (f.sources.includes('/security-review') && f.security === false) {
      errors.push(`${where}: a /security-review finding is a security finding, but "security" is false`);
    }
    if (f.steering === true && f.security !== true) {
      errors.push(`${where}: steering text is a security finding, but "security" is false`);
    }
    if (f.steering === true && SEVERITY_RANK[f.severity] < SEVERITY_RANK.MEDIUM) {
      errors.push(`${where}: steering text is at least MEDIUM, but this one is ${f.severity}`);
    }
    for (const key of ['file', 'line']) {
      if (raw[key] !== undefined && raw[key] !== null && typeof raw[key] !== 'string' && !(key === 'line' && Number.isInteger(raw[key]))) {
        errors.push(`${where}: "${key}" must be a ${key === 'line' ? 'number, "a-b" range' : 'string'} or null`);
      }
    }
    const loc = normalizeLocation(raw.file, raw.line, options.repoRoot);
    f.file = loc.file;
    f.line = loc.line;
    if (f.line && f.line.startsWith('invalid:')) {
      errors.push(`${where}: "line" must be a line number or a "start-end" range with start ≤ end, matching any :LINE in "file"; got line ${JSON.stringify(raw.line)}, file ${JSON.stringify(raw.file)}`);
      f.line = null;
    }
    if (f.line && !f.file) errors.push(`${where}: "line" is set but "file" is not`);
    if (f.file && path.isAbsolute(f.file)) {
      errors.push(`${where}: "file" must be repo-relative (src/api.py), not an absolute path: ${f.file}`);
    }
    if (typeof raw.what !== 'string' || !raw.what.trim()) {
      errors.push(`${where}: "what" (what is wrong) must be a non-empty string`);
    }
    for (const key of ['failure', 'fix', 'call_reason', 'disputed', 'blame']) {
      if (raw[key] !== undefined && raw[key] !== null && typeof raw[key] !== 'string') {
        errors.push(`${where}: "${key}" must be a string`);
      }
      if (f[key] === undefined || (typeof f[key] === 'string' && !f[key].trim())) f[key] = null;
    }
    if (v2) {
      for (const key of V2_TEXT_FIELDS) {
        if (raw[key] !== undefined && raw[key] !== null && typeof raw[key] !== 'string') {
          errors.push(`${where}: "${key}" must be a string`);
        }
        f[key] = typeof raw[key] === 'string' && raw[key].trim() ? raw[key].trim() : null;
      }
      f.evidence = typeof raw.evidence === 'string' ? raw.evidence.trim().toLowerCase() : raw.evidence === undefined ? null : raw.evidence;
      if (raw.reversible !== undefined && raw.reversible !== null && typeof raw.reversible !== 'boolean') {
        errors.push(`${where}: "reversible" must be true or false`);
      }
      f.reversible = typeof raw.reversible === 'boolean' ? raw.reversible : null;
      if (raw.style !== undefined && raw.style !== null && typeof raw.style !== 'boolean') {
        errors.push(`${where}: "style" must be true or false`);
      }
      f.style = raw.style === true;
      if (f.style && f.severity !== 'LOW') errors.push(`${where}: a style finding is LOW, but this one is ${f.severity}`);
      // The call that makes the PR CRITICAL sits on the finding it is about,
      // and every finding that could carry it must make it: one left out
      // must not read as no regression.
      const high = SEVERITY_RANK[f.severity] >= SEVERITY_RANK.HIGH;
      if (raw.perf_regression !== undefined && raw.perf_regression !== null && typeof raw.perf_regression !== 'boolean') {
        errors.push(`${where}: "perf_regression" must be true or false`);
      } else if (f.status === 'introduced' && high && typeof raw.perf_regression !== 'boolean') {
        errors.push(`${where}: an introduced ${f.severity} finding says whether it is a serious "perf_regression" (true or false)`);
      } else if (raw.perf_regression === true && f.status === 'existing') {
        errors.push(`${where}: "perf_regression" is for a regression the diff introduces, but this finding is existing`);
      } else if (raw.perf_regression === true && !high) {
        errors.push(`${where}: a serious performance regression is HIGH or CRITICAL, but this one is ${f.severity}`);
      }
      f.perf_regression = raw.perf_regression === true;
      if (f.status === 'introduced' || f.status === 'existing') {
        const missing = V2_TEXT_FIELDS.filter((key) => !f[key]);
        if (missing.length) {
          errors.push(`${where}: an open finding says ${missing.map((k) => `"${k}"`).join(', ')}: ${missing.length === 1 ? 'it is' : 'they are'} missing or empty`);
        }
        if (!EVIDENCE.includes(f.evidence)) {
          errors.push(`${where}: "evidence" must be one of ${EVIDENCE.join(', ')}, got ${JSON.stringify(raw.evidence)}`);
        }
        if (f.reversible === null) errors.push(`${where}: an open finding says whether its harm is "reversible" (true or false)`);
      } else if (f.evidence !== null && !EVIDENCE.includes(f.evidence)) {
        errors.push(`${where}: "evidence" must be one of ${EVIDENCE.join(', ')}, got ${JSON.stringify(raw.evidence)}`);
      }
    }

    if (f.status === 'introduced') {
      const call = raw.call === undefined || raw.call === null ? null : String(raw.call).trim().toLowerCase();
      if (call !== null && !['must fix', 'contained', 'not contained'].includes(call)) {
        errors.push(`${where}: "call" must be "contained" or "not contained" (must fix is derived), got ${JSON.stringify(raw.call)}`);
      }
      f.call = call;
      if (call === null && SEVERITY_RANK[f.severity] < SEVERITY_RANK.HIGH) {
        errors.push(`${where}: an introduced ${f.severity} needs "call": "contained" or "not contained" (with "call_test" and "call_reason")`);
      }
      if (call === 'not contained') {
        f.call_test = typeof raw.call_test === 'string' ? raw.call_test.trim().toLowerCase() : raw.call_test;
        if (!CALL_TESTS.includes(f.call_test)) {
          errors.push(`${where}: "not contained" needs "call_test": one of ${CALL_TESTS.join(', ')}, got ${JSON.stringify(raw.call_test)}`);
        }
        if (!f.call_reason) errors.push(`${where}: "not contained" needs a "call_reason"`);
      } else if (raw.call_test !== undefined && raw.call_test !== null) {
        errors.push(`${where}: "call_test" goes only with "call": "not contained"`);
      }
    } else {
      for (const key of ['call', 'call_test', 'call_reason', 'disputed', 'cleanup_commit']) {
        if (raw[key] !== undefined && raw[key] !== null) {
          errors.push(`${where}: "${key}" goes only on an introduced finding (this one is ${f.status})`);
        }
      }
    }
    if (f.status === 'resolved') {
      if (typeof raw.fix_commit !== 'string' || !SHA_RE.test(raw.fix_commit.trim())) {
        errors.push(`${where}: a resolved finding needs "fix_commit": the SHA of the commit that fixed it (7-40 hex digits), got ${JSON.stringify(raw.fix_commit)}`);
      } else f.fix_commit = raw.fix_commit.trim().toLowerCase();
    } else if (raw.fix_commit !== undefined && raw.fix_commit !== null) {
      errors.push(`${where}: "fix_commit" goes only on a resolved finding`);
    }
    if (raw.cleanup_commit !== undefined && raw.cleanup_commit !== null) {
      if (typeof raw.cleanup_commit !== 'string' || !SHA_RE.test(raw.cleanup_commit.trim())) {
        errors.push(`${where}: "cleanup_commit" must be a commit SHA (7-40 hex digits)`);
      } else f.cleanup_commit = raw.cleanup_commit.trim().toLowerCase();
    } else f.cleanup_commit = null;
    if (
      f.status === 'existing' &&
      (f.sources.includes('/code-review') || f.sources.includes('/security-review')) &&
      !f.blame
    ) {
      errors.push(`${where}: an existing finding from a built-in review has no "blame" (the \`git blame\` evidence that its lines predate the branch)`);
    }
    findings.push(f);
  });

  const byId = new Map(findings.map((f) => [f.id, f]));
  const dropped = [];
  (Array.isArray(obj.dropped) ? obj.dropped : []).forEach((raw, i) => {
    const where = `dropped[${i}]`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(`${where}: must be an object`);
      return;
    }
    for (const key of Object.keys(raw)) {
      if (!DROPPED_KEYS.has(key)) errors.push(`${where}: unknown field "${key}"`);
    }
    const d = {
      source: typeof raw.source === 'string' ? raw.source.trim() : raw.source,
      candidate: raw.candidate,
      reason: typeof raw.reason === 'string' ? raw.reason.trim().toLowerCase() : raw.reason,
      detail: raw.detail === undefined ? null : raw.detail,
      merged_into: typeof raw.merged_into === 'string' ? raw.merged_into.trim().toUpperCase() : raw.merged_into,
    };
    if (!sourcesAllowed.includes(d.source)) errors.push(`${where}: "source" must be one of ${sourcesAllowed.join(', ')}`);
    if (typeof d.candidate !== 'string' || !d.candidate.trim()) errors.push(`${where}: "candidate" must name what was dropped`);
    if (!DROP_REASONS.includes(d.reason)) {
      errors.push(`${where}: "reason" must be one of ${DROP_REASONS.join(', ')} (anything else is a finding, not a drop)`);
    } else if (d.reason === 'cant-happen') {
      if (d.source !== '/code-review') errors.push(`${where}: only a /code-review candidate is dropped as "cant-happen"`);
      if (typeof d.detail !== 'string' || !d.detail.trim()) errors.push(`${where}: "cant-happen" needs "detail": the code path that rules it out`);
    } else if (d.reason === 'merged') {
      const target = byId.get(d.merged_into);
      if (d.source !== '/code-review') errors.push(`${where}: only a /code-review candidate is dropped as "merged"`);
      if (!target) {
        errors.push(`${where}: "merged" needs "merged_into": the ID of a finding in this report, got ${JSON.stringify(raw.merged_into)}`);
      } else if (!target.sources.includes('/code-review')) {
        errors.push(`${where}: ${d.merged_into} does not name /code-review in its sources; a candidate merged into a finding is one of its sources`);
      }
    } else if (d.reason === 'style' && (typeof d.detail !== 'string' || !d.detail.trim())) {
      errors.push(`${where}: "style" needs "detail": what the style point was (dropped because no project rule requires it)`);
    }
    dropped.push(d);
  });

  const gaps = [];
  (Array.isArray(obj.gaps) ? obj.gaps : []).forEach((g, i) => {
    if (typeof g !== 'string') errors.push(`gaps[${i}]: must be a string`);
    else if (g.trim() && !/^none\.?$/i.test(g.trim())) gaps.push(g.trim());
  });

  if (Number.isInteger(options.codeReviewCandidates)) {
    const kept = findings.filter((f) => f.sources.includes('/code-review')).length;
    const drops = dropped.filter((d) => d.source === '/code-review').length;
    if (kept + drops < options.codeReviewCandidates) {
      errors.push(
        `/code-review reported ${options.codeReviewCandidates} candidate(s), but this report accounts for ${kept + drops} (${kept} finding(s) naming /code-review as a source, ${drops} /code-review dropped entr${drops === 1 ? 'y' : 'ies'}): every candidate is accounted for, as a finding or a "dropped" entry`
      );
    }
  }

  if (v2) {
    const style = findings.filter((f) => f.style && f.status !== 'resolved').length;
    if (style > STYLE_CAP) {
      errors.push(`${style} style findings, but the cap is ${STYLE_CAP}: keep the ${STYLE_CAP} that matter most and drop the rest`);
    }
  }

  const report = {
    schema: v2 ? SCHEMA_V2 : SCHEMA,
    ...(v2 ? { one_way_door: oneWayDoor, one_way_reason: oneWayReason } : {}),
    kind,
    range: typeof obj.range === 'string' ? obj.range : null,
    merge_base: typeof obj.merge_base === 'string' ? obj.merge_base : null,
    files_reviewed: Number.isInteger(obj.files_reviewed) ? obj.files_reviewed : null,
    findings,
    dropped,
    gaps,
  };
  return { report, errors };
}

/**
 * What the reviewer no longer writes, from its findings: each introduced
 * finding's call (`must fix` for every CRITICAL/HIGH, and for every in-scope
 * MEDIUM when there are 2+; otherwise the reviewer's own call, a stray
 * `must fix` read as contained), the Fix loop, and the Verdict.
 */
function derive(report) {
  const introduced = report.findings.filter((f) => f.status === 'introduced');
  const outOfScope = (f) => f.call === 'not contained' && f.call_test === 'scope';
  const critHigh = introduced.filter((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK.HIGH);
  const inScopeMediums = introduced.filter((f) => f.severity === 'MEDIUM' && !outOfScope(f));
  const calls = new Map();
  for (const f of introduced) {
    let call;
    if (SEVERITY_RANK[f.severity] >= SEVERITY_RANK.HIGH) call = 'must fix';
    else if (f.severity === 'MEDIUM' && inScopeMediums.length >= 2 && !outOfScope(f)) call = 'must fix';
    else if (f.call === 'not contained') call = 'not contained';
    else call = 'contained';
    calls.set(f.id, call);
  }
  const containedMedium = introduced.some((f) => f.severity === 'MEDIUM' && calls.get(f.id) === 'contained');
  const fixLoop = critHigh.length > 0 || inScopeMediums.length >= 2 || containedMedium ? 'REQUIRED' : 'NOT REQUIRED';
  const highest = highestOf(introduced);
  return {
    calls,
    fixLoop,
    fixLoopIds: introduced.filter((f) => ['must fix', 'contained'].includes(calls.get(f.id)) && (SEVERITY_RANK[f.severity] >= SEVERITY_RANK.MEDIUM)).map((f) => f.id),
    verdict: highest ? `ISSUES (${highest})` : 'PASS',
    highest,
  };
}

/** Whether `sha` names one of `shas` (either may be the short form). */
function sameCommit(sha, shas) {
  if (!sha) return false;
  const a = sha.toLowerCase();
  return shas.some((s) => {
    const b = String(s).toLowerCase();
    return b.length >= 7 && (a.startsWith(b) || b.startsWith(a));
  });
}

/**
 * Carry the record of open introduced findings (first grades) through one
 * report, in run order, by ID. `state` is the previous call's result, or `{}`
 * before the first report. A record finding is closed when its ID is
 * introduced at the same or a higher severity (keeping `security`) or
 * resolved with a fix commit at the same or a higher severity. Otherwise
 * (existing, a lower grade, or gone) it is `unmatched` and stays open at its
 * first grade. An ID an earlier report used that is no longer open may not
 * come back as introduced or existing (`reused`): a new finding takes a new
 * number. An existing finding is held in `existing` by ID with its file and
 * security flag: a later report may list it again unchanged, leave it out, or
 * resolve it, and anything else is `existingChanged`. A resolved entry may
 * repeat. Entries whose `fix_commit` or
 * `cleanup_commit` is in `reverted` are ignored: a reverted fix leaves its
 * finding open, and a defect in a reverted commit is gone.
 */
function carryRecord(state, report, reverted = []) {
  const record = state.record || [];
  const seen = new Set(state.seen || []);
  const existing = new Map(state.existing || []);
  const open = new Set(record.map((r) => r.id));
  const reportIndex = (state.reportIndex || 0) + 1;
  const entries = report.findings.filter(
    (f) => !sameCommit(f.fix_commit, reverted) && !sameCommit(f.cleanup_commit, reverted)
  );
  const revertedFix = new Set(
    report.findings.filter((f) => f.status === 'resolved' && sameCommit(f.fix_commit, reverted)).map((f) => f.id)
  );
  const byId = new Map(entries.map((f) => [f.id, f]));
  const reused = entries.filter(
    (f) => !existing.has(f.id) && f.status !== 'resolved' && seen.has(f.id) && !open.has(f.id)
  );
  // An existing finding keeps its ID, file and security flag for the run and
  // leaves only as resolved (a fix commit removed it): its ID is never handed
  // to another finding.
  const existingChanged = entries
    .filter((f) => existing.has(f.id) && f.status !== 'resolved')
    .map((f) => ({ f, was: existing.get(f.id) }))
    .filter(({ f, was }) => f.status !== 'existing' || f.file !== was.file || (was.security && !f.security));
  const unmatched = record.filter((r) => {
    const f = byId.get(r.id);
    const closes = f && (f.status === 'introduced' || f.status === 'resolved');
    return !(closes && SEVERITY_RANK[f.severity] >= SEVERITY_RANK[r.severity] && (f.security || !r.security));
  });
  const derived = derive(report);
  const left = [...unmatched];
  const next = [];
  for (const f of entries) {
    if (f.status !== 'introduced') continue;
    const i = left.findIndex((r) => r.id === f.id);
    const prev = i >= 0 ? left.splice(i, 1)[0] : record.find((r) => r.id === f.id);
    const severity = prev && SEVERITY_RANK[prev.severity] > SEVERITY_RANK[f.severity] ? prev.severity : f.severity;
    next.push({
      ...f,
      severity,
      security: Boolean((prev && prev.security) || f.security),
      call: derived.calls.get(f.id),
      firstReport: prev ? prev.firstReport : reportIndex,
      firstKind: prev ? prev.firstKind : report.kind,
      revertedFix: false,
    });
  }
  for (const r of left) next.push({ ...r, revertedFix: r.revertedFix || revertedFix.has(r.id) });
  for (const f of entries) {
    seen.add(f.id);
    if (f.status === 'resolved') existing.delete(f.id);
    if (f.status === 'existing' && !open.has(f.id) && !existing.has(f.id)) {
      existing.set(f.id, { file: f.file, security: f.security, severity: f.severity });
    }
  }
  return { record: next, seen: [...seen], existing: [...existing], reportIndex, unmatched, reused, existingChanged };
}

/**
 * Check `report` against the reports before it in the run (first review
 * first): the first grade holds, and an introduced finding leaves only as
 * resolved with its fix commit. Returns the errors.
 */
function checkCarriedForward(previous, report, reverted = []) {
  const errors = [];
  let state = {};
  for (const p of previous) state = carryRecord(state, p, reverted);
  const res = carryRecord(state, report, reverted);
  for (const f of res.reused) {
    errors.push(`${f.id}: an earlier report used this ID and it is no longer open (it was resolved); an ID is never reused`);
  }
  for (const { f, was } of res.existingChanged) {
    errors.push(
      `${f.id}: an earlier report listed it as an existing${was.security ? ' security' : ''} finding (${was.file || 'no file'}); under its ID it stays existing, at that file${was.security ? ' and a security finding' : ''}, or leaves as resolved with the "fix_commit" that removed it, and a new finding takes a new ID`
    );
  }
  for (const r of res.unmatched) {
    errors.push(
      `${r.id}: an earlier report graded it introduced ${r.severity}${r.security ? ' security' : ''} (${r.file || 'no file'}), and this report doesn't keep that grade${r.security ? ' (security included)' : ''}: a finding stays open at its first grade or higher until it is resolved with a "fix_commit"; a grade may rise but never fall or turn existing`
    );
  }
  return errors;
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

/** Read and validate a report file. Throws on a file or JSON error. */
function loadReport(file, options = {}) {
  const text = fs.readFileSync(file, 'utf8');
  return validateReport(extractReport(text), options);
}

/**
 * The open introduced findings after every report of a run, at their first
 * grade, each with its derived call, `firstKind` (the kind of report that
 * first listed it) and `revertedFix`. Also the run's existing findings (each
 * from its latest mention, keeping the security flag and the highest severity
 * any report gave it), the resolved ones, each steering finding once, and
 * every report's dropped entries and gaps.
 */
function runState(reports, reverted = []) {
  let state = {};
  for (const r of reports) state = carryRecord(state, r, reverted);
  // A re-review lists earlier introduced findings again, but not always the
  // existing ones, dropped candidates or gaps: carry each finding by ID from
  // its latest mention, and keep every report's dropped and gaps entries.
  // An existing finding keeps the security flag and the highest severity any
  // report gave it.
  const latest = new Map();
  for (const r of reports) {
    for (const f of r.findings) {
      if (f.status === 'resolved' && sameCommit(f.fix_commit, reverted)) continue;
      const prev = latest.get(f.id);
      latest.set(f.id, prev && prev.status === 'existing' && f.status === 'existing' ? {
        ...f,
        security: Boolean(prev.security || f.security),
        severity: SEVERITY_RANK[prev.severity] > SEVERITY_RANK[f.severity] ? prev.severity : f.severity,
      } : f);
    }
  }
  const union = (key) => {
    const seen = new Set();
    return reports.flatMap((r) => r[key] || []).filter((x) => {
      const k = JSON.stringify(x);
      return seen.has(k) ? false : (seen.add(k), true);
    });
  };
  const steeringById = new Map();
  for (const r of reports) for (const f of r.findings) if (f.steering) steeringById.set(f.id, f);
  const steering = [...steeringById.values()];
  const openIds = new Set((state.record || []).map((f) => f.id));
  const carried = [...latest.values()].filter((f) => !openIds.has(f.id));
  return {
    open: state.record || [],
    existing: carried.filter((f) => f.status === 'existing'),
    resolved: carried.filter((f) => f.status === 'resolved' && !sameCommit(f.fix_commit, reverted)),
    steering,
    dropped: union('dropped'),
    gaps: union('gaps'),
  };
}

/** Highest severity among `findings`, or null. */
function highestOf(findings) {
  return findings.reduce(
    (acc, f) => (!acc || SEVERITY_RANK[f.severity] > SEVERITY_RANK[acc] ? f.severity : acc),
    null
  );
}

/**
 * The reviewing gates' rows from the open findings: a gate is `ISSUES (<highest>)`
 * when an open finding names its source, else `PASS`. A built-in that did not
 * run keeps the record ship mode gives for it (`NOT RUN`, `N/A`,
 * `N/A — docs-only diff`); `ran` or nothing derives the row.
 */
function gateVerdicts(open, builtins = {}) {
  const row = (source) => {
    const h = highestOf(open.filter((f) => f.sources.includes(source)));
    return h ? `ISSUES (${h})` : 'PASS';
  };
  const builtin = (name, source) => {
    const rec = builtins[name];
    return rec && rec !== 'ran' ? rec : row(source);
  };
  return {
    'Code review': row('code-reviewer'),
    'Code review (built-in)': builtin('Code review (built-in)', '/code-review'),
    'Security (built-in)': builtin('Security (built-in)', '/security-review'),
  };
}

function locationText(f) {
  if (!f.file) return null;
  return f.line ? `${f.file}:${f.line}` : f.file;
}

function oneLine(text) {
  return String(text || '').replace(/\s*\n\s*/g, ' ').trim();
}

/** A finding as a report bullet, in the markdown format of earlier versions. */
function findingBullet(f, call) {
  const head = `- **[${f.severity}]**${f.security ? ' [security]' : ''} (${f.sources.join(', ')}) ${f.id}`;
  const loc = locationText(f);
  const where = `${loc ? ` ${loc}` : ''}${f.harness ? ' (harness)' : ''}`;
  if (f.status === 'resolved') return `${head}${where} — ${oneLine(f.what)} — fixed in ${f.fix_commit}`;
  let text = `${head}${where} — ${oneLine(f.what)}`;
  if (f.failure) text += ` Failure: ${oneLine(f.failure)}`;
  if (f.fix) text += ` Fix: ${oneLine(f.fix)}`;
  if (f.status === 'existing' && f.blame) text += ` Blame: ${oneLine(f.blame)}`;
  if (f.status === 'introduced') {
    if (f.cleanup_commit) text += ` Cleanup commit: ${f.cleanup_commit}.`;
    if (f.disputed) text += ` Disputed: ${oneLine(f.disputed)}`;
    text += ` → ${call === 'not contained' ? `not contained: ${f.call_test} — ${oneLine(f.call_reason)}` : call}`;
  }
  return text;
}

function droppedBullet(d) {
  if (d.reason === 'cant-happen') return `- ${d.source}: ${oneLine(d.candidate)} — can't happen: ${oneLine(d.detail)}`;
  if (d.reason === 'merged') return `- ${d.source}: ${oneLine(d.candidate)} — merged into ${d.merged_into}`;
  return `- style (${d.source}): ${oneLine(d.candidate)}${d.detail ? ` (${oneLine(d.detail)})` : ''} — no project rule`;
}

/**
 * The markdown report for one validated report. `builtins` maps a built-in
 * gate name to ship mode's record for it; the Gate Verdicts table carries a
 * built-in row only when it is given.
 */
function renderReport(report, options = {}) {
  const d = derive(report);
  const intro = report.findings.filter((f) => f.status === 'introduced');
  const fixLoopNote = d.fixLoop === 'REQUIRED' ? ` (${d.fixLoopIds.join(', ')})` : '';
  const lines = [];
  const files = report.files_reviewed === null ? '' : ` — ${report.files_reviewed} files`;
  lines.push(`## Code Review${files}`);
  if (report.range) lines.push(`**Scope:** ${report.range}${report.merge_base ? ` (merge base: ${report.merge_base})` : ''}`);
  lines.push(`**Verdict:** ${d.verdict}`);
  lines.push(`**Fix loop:** ${d.fixLoop}${fixLoopNote}`);
  const section = (title, items) => {
    lines.push('', `### ${title}`);
    if (items.length === 0) lines.push('None');
    else lines.push(...items);
  };
  section('Introduced', intro.map((f) => findingBullet(f, d.calls.get(f.id))));
  section('Existing', report.findings.filter((f) => f.status === 'existing').map((f) => findingBullet(f)));
  const resolved = report.findings.filter((f) => f.status === 'resolved');
  if (resolved.length > 0 || report.kind !== 'review') section('Resolved', resolved.map((f) => findingBullet(f)));
  section('Dropped', report.dropped.map(droppedBullet));
  const builtins = options.builtins || {};
  const gates = gateVerdicts(intro, builtins);
  lines.push('', '### Gate Verdicts', '| Gate | Verdict |', '|------|---------|');
  lines.push(`| Code review | ${gates['Code review']} |`);
  for (const g of BUILTIN_DIMENSIONS) {
    if (builtins[g]) lines.push(`| ${g} | ${gates[g]} |`);
  }
  section('Gaps', report.gaps.map((g) => `- ${oneLine(g)}`));
  return lines.join('\n') + '\n';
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

/**
 * Check one report file the way ship mode does: fields, the run's earlier
 * reports, existing findings against the changed lines, and the
 * /code-review candidates. Returns `{ ok, errors, report, derived }`.
 */
function checkReportFile(file, options = {}) {
  const errors = [];
  let report = null;
  try {
    const res = loadReport(file, options);
    report = res.report;
    errors.push(...res.errors);
  } catch (err) {
    return { ok: false, errors: [err.message], report: null, derived: null };
  }
  const previous = [];
  (options.previous || []).forEach((p, i) => {
    try {
      const res = loadReport(p, { repoRoot: options.repoRoot });
      if (res.errors.length > 0) {
        errors.push(`earlier report ${i + 1} (${p}) is itself invalid: ${res.errors[0]}${res.errors.length > 1 ? ` (+${res.errors.length - 1} more)` : ''}`);
      }
      previous.push(res.report);
    } catch (err) {
      errors.push(`earlier report ${i + 1} (${p}): ${err.message}`);
    }
  });
  if (report) {
    errors.push(...checkCarriedForward(previous.filter(Boolean), report, options.reverted || []));
    if (options.changedLines) errors.push(...checkExistingOnChangedLines(report, options.changedLines));
    if (options.branchCommits) errors.push(...checkFixCommits(report, options.branchCommits));
  }
  return { ok: errors.length === 0, errors, report, derived: report ? derive(report) : null };
}

/** Print a failed check, addressed to whoever passes it back to code-reviewer. */
function printInvalid(errors, file) {
  console.log(`INVALID: ${errors.length} violation(s) in the code-reviewer report ${file}. Send these errors and the report's path back to code-reviewer for a redo; don't change the report:`);
  for (const e of errors) console.log(`- ${e}`);
}

function printHelp() {
  console.log(`Usage:
  review-report.js check --review-file <file> --base <base> [--head <ref>]
      [--previous <earlier report> ...] [--code-review-candidates <n>] [--reverted <sha> ...] [--json]
  review-report.js render --review-file <file> [--previous <earlier report> ...]
      [--builtin "Code review (built-in)=<ran|NOT RUN|N/A|N/A — docs-only diff>"] [--builtin "Security (built-in)=..."]

<file> holds the code-reviewer report (schema code-review/v1): the JSON file
the reviewer wrote, or a reply ending in one \`\`\`json block. Pass every earlier report
of the run as --previous, first review first.

check   exit 0 "OK" with the derived Verdict and Fix loop; exit 1 "INVALID:"
        with every violation (pass them to the reviewer verbatim); exit 2 on
        a usage or file error.
render  print the markdown report (after the same field checks).`);
}

function parseArgs(argv) {
  const opts = { previous: [], reverted: [], builtins: {}, json: false };
  const need = (i, flag) => {
    if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Error(`${flag} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--review-file') opts.reviewFile = need(i++, a);
    else if (a === '--previous') opts.previous.push(need(i++, a));
    else if (a === '--base') opts.base = need(i++, a);
    else if (a === '--head') opts.head = need(i++, a);
    else if (a === '--repo-dir') opts.repoDir = need(i++, a);
    else if (a === '--reverted') opts.reverted.push(need(i++, a));
    else if (a === '--code-review-candidates') {
      const n = Number(need(i++, a));
      if (!Number.isInteger(n) || n < 0) throw new Error('--code-review-candidates needs a whole number');
      opts.codeReviewCandidates = n;
    } else if (a === '--builtin') {
      const v = need(i++, a);
      const m = v.match(/^(Code review \(built-in\)|Security \(built-in\))=(.+)$/);
      if (!m) throw new Error(`--builtin expects "Code review (built-in)=<record>" or "Security (built-in)=<record>", got "${v}"`);
      opts.builtins[m[1]] = m[2].trim();
    } else throw new Error(`unknown argument ${a}`);
  }
  return opts;
}

function main(argv) {
  const cmd = argv[0];
  if (!cmd || cmd === '--help' || cmd === '-h') {
    printHelp();
    return cmd ? 0 : 2;
  }
  let opts;
  try {
    opts = parseArgs(argv.slice(1));
    if (!opts.reviewFile) throw new Error('--review-file is required');
    if (!fs.existsSync(opts.reviewFile)) throw new Error(`file not found: ${opts.reviewFile}`);
    for (const p of opts.previous) if (!fs.existsSync(p)) throw new Error(`file not found: ${p}`);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    return 2;
  }
  let repoRoot = null;
  try {
    repoRoot = repoRootOf(opts.repoDir);
  } catch {
    repoRoot = null;
  }

  if (cmd === 'check') {
    if (!opts.base) {
      console.error('Error: --base is required: an existing finding is checked against the lines the branch changed');
      return 2;
    }
    let changedLines;
    let branchCommits;
    try {
      if (!repoRoot) throw new Error('not inside a git work tree');
      changedLines = getChangedLines(repoRoot, opts.base, opts.head || 'HEAD');
      branchCommits = getBranchCommits(repoRoot, opts.base, opts.head || 'HEAD');
    } catch (err) {
      console.error(`Error: could not diff against base "${opts.base}": ${err.message}`);
      return 2;
    }
    const res = checkReportFile(opts.reviewFile, { ...opts, repoRoot, changedLines, branchCommits });
    if (opts.json) {
      console.log(JSON.stringify({
        ok: res.ok,
        errors: res.errors,
        verdict: res.derived && res.derived.verdict,
        fix_loop: res.derived && res.derived.fixLoop,
        fix_loop_ids: res.derived && res.derived.fixLoopIds,
      }, null, 2));
    } else if (res.ok) {
      const intro = res.report.findings.filter((f) => f.status === 'introduced');
      console.log(`OK: report valid. Verdict: ${res.derived.verdict}. Fix loop: ${res.derived.fixLoop}${res.derived.fixLoopIds.length ? ` (${res.derived.fixLoopIds.join(', ')})` : ''}.`);
      console.log(`introduced: ${intro.length}, existing: ${res.report.findings.filter((f) => f.status === 'existing').length}, resolved: ${res.report.findings.filter((f) => f.status === 'resolved').length}, disputed: ${intro.filter((f) => f.disputed).length}, steering: ${res.report.findings.filter((f) => f.steering).length}`);
      for (const f of intro) console.log(`${f.id} ${f.severity}${f.security ? ' security' : ''} → ${res.derived.calls.get(f.id)}`);
    } else {
      printInvalid(res.errors, opts.reviewFile);
    }
    return res.ok ? 0 : 1;
  }

  if (cmd === 'render') {
    const res = checkReportFile(opts.reviewFile, { ...opts, repoRoot });
    if (!res.ok) {
      printInvalid(res.errors, opts.reviewFile);
      return 1;
    }
    process.stdout.write(renderReport(res.report, { builtins: opts.builtins }));
    return 0;
  }

  console.error(`Error: unknown command "${cmd}" (expected check or render)`);
  return 2;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = {
  SCHEMA,
  SCHEMA_V2,
  SCHEMAS,
  EVIDENCE,
  STYLE_CAP,
  SEVERITY_RANK,
  REVIEW_SOURCES,
  extractReport,
  normalizeLocation,
  checkFixCommits,
  validateReport,
  derive,
  carryRecord,
  checkCarriedForward,
  parseChangedLines,
  getChangedLines,
  checkExistingOnChangedLines,
  loadReport,
  checkReportFile,
  runState,
  gateVerdicts,
  highestOf,
  locationText,
  oneLine,
  renderReport,
  sameCommit,
  repoRootOf,
  main,
};
