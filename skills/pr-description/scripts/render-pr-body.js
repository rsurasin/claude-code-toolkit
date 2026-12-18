#!/usr/bin/env node
'use strict';

/**
 * Render the whole PR body from data: the model's prose and gate results
 * (an input JSON, schema pr-body/v1) plus every code-reviewer report of the
 * run (code-review/v1, first review first). The script writes the Risk
 * Assessment table and level, the Unresolved findings list (security
 * findings in the private form), the mandatory items of the Needs human
 * review line and the existing issues; the model writes only the prose,
 * which is checked for secrets, task-file trace and security locations.
 * Prints a summary JSON for the ship report.
 */

const fs = require('node:fs');
const path = require('node:path');
const rr = require('./review-report');
const { DIMENSIONS, BUILTIN_DIMENSIONS, SEVERITY_RANK, parseResult, computeRiskLevel } = require('./verify-risk-level');
const {
  isHarnessFile,
  isDocsOnlyDiff,
  findMdAsCodeConfigs,
  getChangedEntries,
  checkProse,
  redactLocation,
  scanForSecrets,
  DEV_TASKS_LEAK_RE,
} = require('./check-pr-body');

const INPUT_SCHEMA = 'pr-body/v1';
const MODES = ['ship', 'release', 'standalone'];
const BUILTIN_GATES = [...BUILTIN_DIMENSIONS];
const EXTRA_SOURCES = ['tests', 'verify', 'runtime-verification', 'code-reviewer', '/code-review', '/security-review'];
const SOURCE_TO_GATE = {
  'code-reviewer': 'Code review',
  '/code-review': 'Code review (built-in)',
  '/security-review': 'Security (built-in)',
  tests: 'Tests',
  verify: 'Runtime verification',
  'runtime-verification': 'Runtime verification',
};
const VERIFIED_BY = {
  'Code review': '`code-reviewer` agent',
  'Code review (built-in)': '`/code-review` skill',
  'Security (built-in)': '`/security-review` skill',
};
const REASON_RE =
  /^(?:not contained:\s*(?:scope|contract|size)\s*—\s*\S.*|awaiting author decision|author chose to proceed|stopped after 2 fix rounds|cleanup fix not confirmed|found by the closing review|not attempted:\s*run stopped at\s+\S.*|release shipped without a fix PR)$/i;
const INPUT_KEYS = new Set([
  'schema', 'mode', 'summary', 'reversibility', 'reversibility_note', 'risk_note', 'gates', 'findings',
  'reasons', 'default_reason', 'fix_rounds', 'review_failed', 'failing_tests', 'skipped_gates',
  'serious_perf_regression', 'needs_human_review', 'fix_loop_harness_files', 'new_behavior', 'changes',
  'testing', 'output', 'how_to_review', 'notes', 'checklist', 'release',
]);

const str = (v) => typeof v === 'string' && v.trim() !== '';
const oneLine = rr.oneLine;

/** Check the input's fields; returns the errors. */
function validateInput(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['input must be a JSON object'];
  for (const k of Object.keys(input)) if (!INPUT_KEYS.has(k)) errors.push(`input: unknown field "${k}"`);
  if (input.schema !== undefined && input.schema !== INPUT_SCHEMA) errors.push(`input: "schema" must be "${INPUT_SCHEMA}"`);
  if (input.mode !== undefined && !MODES.includes(input.mode)) errors.push(`input: "mode" must be one of ${MODES.join(', ')}`);
  for (const k of ['summary', 'reversibility_note', 'risk_note', 'new_behavior', 'changes', 'testing', 'output']) {
    if (!str(input[k])) errors.push(`input: "${k}" must be a non-empty string`);
  }
  if (!['two-way', 'one-way'].includes(input.reversibility)) errors.push('input: "reversibility" must be "two-way" or "one-way"');
  if (input.how_to_review !== undefined && !str(input.how_to_review)) errors.push('input: "how_to_review" must be a non-empty string when given');
  for (const k of ['notes', 'needs_human_review', 'fix_loop_harness_files']) {
    if (input[k] !== undefined && (!Array.isArray(input[k]) || input[k].some((x) => !str(x)))) {
      errors.push(`input: "${k}" must be an array of non-empty strings`);
    }
  }
  for (const k of ['review_failed', 'failing_tests', 'skipped_gates', 'serious_perf_regression']) {
    if (input[k] !== undefined && typeof input[k] !== 'boolean') errors.push(`input: "${k}" must be true or false`);
  }
  if (input.fix_rounds !== undefined && ![0, 1, 2].includes(input.fix_rounds)) errors.push('input: "fix_rounds" must be 0, 1 or 2');
  if (input.default_reason !== undefined && !REASON_RE.test(String(input.default_reason).trim())) {
    errors.push(`input: "default_reason" is not an allowed reason: "${input.default_reason}"`);
  }
  if (input.reasons !== undefined) {
    if (!input.reasons || typeof input.reasons !== 'object' || Array.isArray(input.reasons)) errors.push('input: "reasons" must map finding IDs to reasons');
    else {
      for (const [id, reason] of Object.entries(input.reasons)) {
        if (!REASON_RE.test(String(reason).trim())) errors.push(`input: reasons.${id} is not an allowed reason: "${reason}"`);
      }
    }
  }
  const gates = input.gates;
  if (!gates || typeof gates !== 'object' || Array.isArray(gates)) {
    errors.push('input: "gates" must be an object with "Tests" and "Runtime verification" (and the built-ins\' records)');
  } else {
    for (const g of Object.keys(gates)) if (!DIMENSIONS.includes(g)) errors.push(`input: gates has unknown gate "${g}"`);
    for (const g of ['Tests', 'Runtime verification']) {
      if (!gates[g] || !str(gates[g].result)) errors.push(`input: gates["${g}"].result is required`);
    }
    if ((input.mode || 'ship') !== 'standalone') {
      for (const g of BUILTIN_GATES) {
        if (!gates[g] || !str(gates[g].result)) {
          errors.push(`input: gates["${g}"].result is required in ship and release mode: "ran", "NOT RUN — <why>" or "N/A — <why>"`);
        }
      }
    }
  }
  if (input.findings !== undefined) {
    if (!Array.isArray(input.findings)) errors.push('input: "findings" must be an array');
    else {
      input.findings.forEach((f, i) => {
        const where = `input: findings[${i}]`;
        if (!f || typeof f !== 'object') return errors.push(`${where} must be an object`);
        if (!SEVERITY_RANK[f.severity]) errors.push(`${where}.severity must be LOW, MEDIUM, HIGH or CRITICAL`);
        if (!Array.isArray(f.sources) || f.sources.length === 0 || f.sources.some((s) => !EXTRA_SOURCES.includes(s))) {
          errors.push(`${where}.sources must be a non-empty array of ${EXTRA_SOURCES.join(', ')}`);
        }
        if (!str(f.what)) errors.push(`${where}.what must be a non-empty string`);
        if (f.security !== undefined && typeof f.security !== 'boolean') errors.push(`${where}.security must be true or false`);
        if (f.reason !== undefined && !REASON_RE.test(String(f.reason).trim())) errors.push(`${where}.reason is not an allowed reason: "${f.reason}"`);
        if (f.location !== undefined && f.location !== null && !str(f.location)) errors.push(`${where}.location must be a string`);
        if (input.mode !== 'standalone' && Array.isArray(f.sources) && f.sources.some((s) => !['tests', 'verify', 'runtime-verification'].includes(s))) {
          errors.push(`${where}: in ship and release mode a reviewer's findings come from its reports; "findings" holds only tests, verify and runtime-verification ones`);
        }
      });
    }
  }
  if (input.mode === 'release') {
    const r = input.release;
    if (!r || !str(r.features) || !str(r.release_steps)) errors.push('input: release mode needs "release": { "features", "release_steps" } (and "closes": [N])');
    else if (r.closes !== undefined && (!Array.isArray(r.closes) || r.closes.some((n) => !Number.isInteger(n) || n < 1))) {
      errors.push('input: release.closes must be an array of issue numbers');
    }
  }
  return errors;
}

function gateRecord(input, gate) {
  const g = input.gates && input.gates[gate];
  return g && str(g.result) ? g.result.trim() : null;
}

/**
 * Build everything derived: gate rows, open findings with their reasons,
 * Needs human review items, risk. Returns `{ errors, data }`.
 */
function buildBody(input, reports, options = {}) {
  const errors = [];
  const mode = input.mode || 'ship';
  const reviewFailed = Boolean(input.review_failed);
  const reverted = options.reverted || [];
  if (mode !== 'standalone' && !reviewFailed && reports.length === 0) {
    errors.push('ship and release mode need every code-reviewer report of the run as --review-file (or "review_failed": true)');
  }
  const run = rr.runState(reports, reverted);
  const open = reviewFailed ? [] : run.open;

  // Gate rows.
  const rows = {};
  const reviewRows = rr.gateVerdicts(open, Object.fromEntries(BUILTIN_GATES.map((g) => [g, gateRecord(input, g) || 'ran'])));
  for (const gate of DIMENSIONS) {
    const rec = gateRecord(input, gate);
    if (gate === 'Tests' || gate === 'Runtime verification') rows[gate] = rec;
    else if (reviewFailed) {
      rows[gate] = rec && /^N\/A/.test(rec) && gate !== 'Code review' ? rec : 'NOT RUN';
    } else {
      const fromReports = !(mode === 'standalone' && reports.length === 0);
      rows[gate] = fromReports ? reviewRows[gate] : rec || 'NOT RUN';
      if (gate === 'Code review' && fromReports && rec && rec !== reviewRows[gate]) {
        errors.push(`input: gates["Code review"] is derived from the code-reviewer reports (${reviewRows[gate]}); leave it out`);
      }
    }
  }
  // Non-reviewer findings raise their own gate row (Tests, Runtime verification).
  const extras = (input.findings || []).map((f) => ({ ...f, security: Boolean(f.security) || f.sources.includes('/security-review') }));
  for (const f of extras) {
    for (const s of f.sources) {
      const gate = SOURCE_TO_GATE[s];
      const cur = parseResult(rows[gate] || '', gate);
      if (!cur.valid || cur.status !== 'ISSUES' || SEVERITY_RANK[cur.severity] < SEVERITY_RANK[f.severity]) {
        if (gate === 'Tests' || gate === 'Runtime verification' || mode === 'standalone') rows[gate] = `ISSUES (${f.severity})`;
      }
    }
  }
  // rows are final from here on: parse each once.
  const parsed = Object.fromEntries(DIMENSIONS.map((g) => [g, parseResult(rows[g] || '', g)]));
  for (const gate of DIMENSIONS) {
    if (!parsed[gate].valid) errors.push(`gate "${gate}": ${parsed[gate].error}`);
  }
  if (mode !== 'standalone') {
    for (const gate of BUILTIN_GATES) {
      const rec = gateRecord(input, gate);
      if (rec && rec !== 'ran' && !/^(?:NOT RUN|N\/A)/.test(rec)) {
        errors.push(`input: gates["${gate}"].result is "${rec}": in ship and release mode a built-in that ran is "ran" (its row comes from the reports), else NOT RUN or N/A`);
      }
    }
  } else {
    // A reviewing gate's ISSUES row needs a finding behind it at that severity.
    for (const gate of ['Code review', ...BUILTIN_GATES]) {
      const p = parsed[gate];
      if (!p.valid || p.status !== 'ISSUES') continue;
      const backed = extras.some((f) => f.severity === p.severity && f.sources.some((src) => SOURCE_TO_GATE[src] === gate));
      if (!backed) errors.push(`gate "${gate}" reads ${rows[gate]} but "findings" has no ${p.severity} finding from that gate; list it`);
    }
  }

  // Docs-only N/A needs a docs-only diff; harness files go on Needs human review.
  let harnessFiles = [];
  const inapplicable = DIMENSIONS.filter((g) => parsed[g].valid && parsed[g].status === 'N/A' && parsed[g].inapplicable);
  if (mode === 'release' && inapplicable.length > 0) {
    errors.push(`${inapplicable.join(', ')}: a release always runs in full gate scope, so "N/A — docs-only diff" is not allowed`);
  }
  if (options.base) {
    try {
      const entries = getChangedEntries(options.repoDir, options.base, options.head || 'HEAD');
      harnessFiles = entries.map((e) => e.path).filter(isHarnessFile);
      if (inapplicable.length > 0 && !isDocsOnlyDiff(entries, findMdAsCodeConfigs(options.repoDir, options.head || 'HEAD').length > 0)) {
        errors.push(`${inapplicable.join(', ')}: "N/A — docs-only diff" needs a docs-only diff, and ${options.base}...${options.head || 'HEAD'} is not one`);
      }
    } catch (err) {
      errors.push(`could not diff against base "${options.base}": ${err.message}`);
    }
  } else if (mode !== 'standalone') {
    errors.push('--base is required in ship and release mode (changed harness files and docs-only scope are read from the diff)');
  } else if (inapplicable.length > 0) {
    errors.push(`${inapplicable.join(', ')}: "N/A — docs-only diff" needs --base to check the diff is docs-only`);
  }

  // Unresolved entries with their reasons.
  const reasons = input.reasons || {};
  const unresolved = [];
  for (const f of open) {
    let reason = reasons[f.id] ? String(reasons[f.id]).trim() : null;
    let reasonByReviewer = false;
    if (!reason) {
      if (f.call === 'not contained') {
        reason = `not contained: ${f.call_test} — ${oneLine(f.call_reason)}`;
        reasonByReviewer = true;
      }
      else if (f.revertedFix) reason = 'cleanup fix not confirmed';
      else if (f.firstKind === 'closing-review') reason = 'found by the closing review';
      else if (input.fix_rounds === 2 && f.severity === 'MEDIUM') reason = 'stopped after 2 fix rounds';
      else if (input.default_reason) reason = String(input.default_reason).trim();
    }
    if (!reason) {
      errors.push(`${f.id} (${f.severity}) is still open: give its reason in "reasons" (e.g. "awaiting author decision", "author chose to proceed") or a "default_reason"`);
      continue;
    }
    unresolved.push({ ...f, reason, reasonByReviewer });
  }
  for (const id of Object.keys(reasons)) {
    if (!open.some((f) => f.id === id)) errors.push(`input: reasons.${id} names no open finding`);
  }
  for (const f of extras) {
    if (!f.reason && !input.default_reason && mode !== 'standalone') errors.push(`input: a ${f.severity} finding from ${f.sources.join(', ')} needs a "reason"`);
    unresolved.push({ ...f, id: null, reason: f.reason || input.default_reason || null, extra: true });
  }
  unresolved.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);

  // Needs human review, most serious first.
  const existingCriticalSecurity = run.existing.some((f) => f.security && f.severity === 'CRITICAL');
  const nhr = [];
  if (reviewFailed) nhr.push('independent review failed twice');
  if (run.steering.length > 0) nhr.push('text written to steer the review was found, details in the ship report');
  if (existingCriticalSecurity && mode !== 'standalone') nhr.push('an existing issue needs your attention, details in the ship report');
  const testsRow = parsed.Tests;
  if (input.failing_tests || (testsRow.valid && testsRow.status === 'ISSUES')) nhr.push('failing tests');
  if (input.skipped_gates) nhr.push('gates skipped in ship mode');
  if (input.serious_perf_regression) nhr.push('serious performance regression');
  const serious = unresolved.filter((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK.MEDIUM);
  if (serious.length > 0) nhr.push(`${serious.length} unresolved finding${serious.length === 1 ? '' : 's'} at MEDIUM or higher (see Unresolved findings)`);
  const awaiting = unresolved.filter((f) => /awaiting author decision/i.test(f.reason || ''));
  if (awaiting.length > 0) nhr.push(`${awaiting.length} finding${awaiting.length === 1 ? '' : 's'} awaiting author decision`);
  const disputed = unresolved.filter((f) => f.disputed);
  if (disputed.length > 0) nhr.push(`${disputed.length} finding${disputed.length === 1 ? '' : 's'} disputed by the reviewer, grade kept`);
  if (input.reversibility === 'one-way') nhr.push(`one-way door: ${oneLine(input.reversibility_note)}`);
  for (const gate of DIMENSIONS) {
    const p = parsed[gate];
    if (p.valid && p.status === 'NOT RUN') nhr.push(`${gate} NOT RUN`);
    else if (p.valid && p.status === 'N/A' && !p.inapplicable) nhr.push(`${gate} N/A (not available)`);
  }
  const fixLoopHarness = new Set(input.fix_loop_harness_files || []);
  // Generated from the diff: a changed file is public there, and the item doesn't tie it to a finding.
  const harnessItems = harnessFiles.map((h) => `changed harness file \`${h}\`${fixLoopHarness.has(h) ? ' (fix loop)' : ''}`);
  nhr.push(...harnessItems);
  const extraNhr = (input.needs_human_review || []).map(oneLine);
  nhr.push(...extraNhr);

  // Risk.
  const risk = computeRiskLevel({
    gates: rows,
    reversibility: input.reversibility,
    unresolvedSeverities: unresolved.map((f) => f.severity),
    failingTests: Boolean(input.failing_tests),
    skippedGates: Boolean(input.skipped_gates),
    seriousPerfRegression: Boolean(input.serious_perf_regression),
    outsideShipMode: mode === 'standalone',
    existingCriticalSecurity,
  });
  if (!risk.ok) errors.push(...risk.errors);

  return {
    errors,
    data: { mode, rows, parsed, unresolved, nhr, extraNhr, harnessItems, risk, run, reviewFailed, clean: reviewerTextCleaner(reports, options.repoDir) },
  };
}

function unresolvedLine(f, clean) {
  const head = `- [${f.severity}] (${f.sources.join(', ')})`;
  if (f.security) return `${head} — security finding, details shared privately`;
  const loc = f.extra ? f.location : rr.locationText(f);
  const byReviewer = (text) => (f.extra ? text : clean(text, f.id));
  let line = `${head}${loc ? ` \`${loc}\`` : ''} — ${byReviewer(oneLine(f.what))}`;
  // A derived not-contained reason keeps its label; only the reviewer's call_reason is cleaned.
  if (f.reason) line += ` — ${f.reasonByReviewer ? `not contained: ${f.call_test} — ${clean(oneLine(f.call_reason), f.id)}` : f.reason}`;
  if (f.disputed) line += `; disputed: ${byReviewer(oneLine(f.disputed))}`;
  return line;
}

const PRIVATE_LOCATION = '<location shared privately>';
const withheld = (id) => `<${id ? `${id}: ` : ''}withheld from the PR body; full text in the code-reviewer report>`;

/**
 * A cleaner for text the reviewer wrote, which the session may not change:
 * each security finding's location (its `path:LINE`, or its file when it has
 * no line) becomes a placeholder unless a non-security finding shares it, and
 * a field that still trips the secret or task-file scan is withheld whole.
 * Any report marking an ID security makes it one.
 */
function reviewerTextCleaner(reports, repoDir) {
  const findings = reports.flatMap((r) => (r && r.findings) || []).filter((f) => f.file);
  const secIds = new Set(findings.filter((f) => f.security).map((f) => f.id));
  const nonSec = findings.filter((f) => !secIds.has(f.id));
  const nonSecLocs = new Set(nonSec.map(rr.locationText));
  const nonSecFiles = new Set(nonSec.map((f) => f.file));
  const locs = new Set();
  for (const f of findings.filter((x) => secIds.has(x.id))) {
    const l = f.line ? rr.locationText(f) : f.file;
    if (!(f.line ? nonSecLocs : nonSecFiles).has(l)) locs.add(l);
  }
  const ordered = [...locs].sort((a, b) => b.length - a.length);
  return (text, id) => {
    const t = ordered.reduce((acc, l) => redactLocation(acc, l, PRIVATE_LOCATION), String(text));
    return DEV_TASKS_LEAK_RE.test(t) || scanForSecrets(t, repoDir === undefined ? null : repoDir).length > 0 ? withheld(id) : t;
  };
}

/** The body markdown from the input's prose and the derived data. */
function renderMarkdown(input, data) {
  const out = [];
  out.push('## Summary', input.summary.trim(), '');
  if (data.mode === 'release') {
    const closes = input.release.closes || [];
    if (closes.length > 0) out.push(...closes.map((n) => `Closes #${n}`), '');
    out.push('## Features in This Release', input.release.features.trim(), '');
    out.push('## Release Steps', input.release.release_steps.trim(), '');
  }
  out.push('## Risk Assessment');
  out.push(`**Risk Level: ${data.risk.level}**`);
  out.push(`**Reversibility:** ${input.reversibility === 'one-way' ? 'One-way door' : 'Two-way door'} — ${oneLine(input.reversibility_note)}`);
  out.push('', '| Dimension | Verified By | Result |', '|-----------|-------------|--------|');
  for (const gate of DIMENSIONS) {
    const g = (input.gates && input.gates[gate]) || {};
    const by = VERIFIED_BY[gate] || (str(g.verified_by) ? oneLine(g.verified_by) : '—');
    out.push(`| ${gate} | ${by} | ${data.rows[gate]} |`);
  }
  out.push('', input.risk_note.trim(), '');
  out.push('## Changes', `**New behavior:** ${input.new_behavior.trim()}`, '', input.changes.trim(), '');
  out.push('## Testing', input.testing.trim(), '');
  out.push('## Screenshots / Output', input.output.trim(), '');
  if (input.how_to_review) out.push('## How to Review', input.how_to_review.trim(), '');
  out.push('## Notes for Reviewers');
  out.push(`**Needs human review:** ${data.nhr.length > 0 ? data.nhr.join('; ') + '.' : 'nothing beyond a normal review.'}`);
  const existing = data.run.existing.filter((f) => !f.security);
  if (existing.length > 0 || (input.notes || []).length > 0) out.push('');
  if (existing.length > 0) {
    out.push('**Existing issues (not introduced by this PR):**');
    for (const f of existing) {
      const loc = rr.locationText(f);
      out.push(`- [${f.severity}] (${f.sources.join(', ')})${loc ? ` \`${loc}\`` : ''} — ${data.clean(oneLine(f.what), f.id)}`);
    }
  }
  for (const n of input.notes || []) out.push(`- ${oneLine(n)}`);
  out.push('', '### Unresolved findings');
  if (data.reviewFailed) out.push('- not reviewed: independent review failed twice');
  else if (data.unresolved.length === 0) out.push('None');
  else out.push(...data.unresolved.map((f) => unresolvedLine(f, data.clean)));
  const c = input.checklist || {};
  const box = (v) => (v ? 'x' : ' ');
  out.push('', '## Checklist');
  out.push(`- [${box(c.tests)}] Tests added/updated for changed logic`);
  out.push(`- [${box(c.docs)}] Documentation updated (if public API changed)`);
  out.push(`- [${box(c.no_secrets)}] No secrets or credentials in the diff or this description`);
  out.push(`- [${box(c.breaking)}] Breaking changes noted (if any)`);
  return out.join('\n') + '\n';
}

/** Ship report lines the data decides. */
function summarize(data) {
  const groups = { ran_clean: [], fixed_then_clean: [], still_have_issues: [], not_run: [], na: [] };
  for (const gate of DIMENSIONS) {
    const p = data.parsed[gate];
    if (!p.valid) continue;
    if (p.status === 'PASS') {
      const src = Object.keys(SOURCE_TO_GATE).filter((s) => SOURCE_TO_GATE[s] === gate);
      const fixed = data.run.resolved.some((f) => f.sources.some((s) => src.includes(s)));
      groups[fixed ? 'fixed_then_clean' : 'ran_clean'].push(gate);
    } else if (p.status === 'ISSUES') groups.still_have_issues.push(`${gate} ${data.rows[gate]}`);
    else if (p.status === 'NOT RUN') groups.not_run.push(gate);
    else groups.na.push(`${gate} ${data.rows[gate]}`);
  }
  const reportedPrivately = [
    ...data.unresolved.filter((f) => f.security).map((f) => ({ kind: 'unresolved', id: f.id, severity: f.severity, location: f.extra ? f.location || null : rr.locationText(f), what: oneLine(f.what), reason: f.reason })),
    ...data.run.existing.filter((f) => f.security).map((f) => ({ kind: 'existing', id: f.id, severity: f.severity, location: rr.locationText(f), what: oneLine(f.what) })),
  ];
  return {
    risk_level: data.risk.level,
    risk_floors: data.risk.floors,
    needs_human_review_label: data.nhr.length > 0,
    needs_human_review: data.nhr,
    gates: data.rows,
    gates_line: groups,
    unresolved: data.unresolved.map((f) => ({ id: f.id, severity: f.severity, security: Boolean(f.security), reason: f.reason })),
    reported_privately: reportedPrivately,
    steering: data.run.steering.map((f) => ({ id: f.id, location: rr.locationText(f) })),
    dropped: data.run.dropped,
    gaps: data.run.gaps,
    existing: data.run.existing.filter((f) => !f.security).map((f) => ({ id: f.id, severity: f.severity, location: rr.locationText(f), what: oneLine(f.what) })),
  };
}

/**
 * Validate, derive, render and prose-check. Returns `{ ok, errors, body, summary }`.
 * `reports` are validated code-review/v1 reports in run order.
 */
function renderPrBody(input, reports, options = {}) {
  const errors = validateInput(input);
  if (errors.length > 0) return { ok: false, errors, body: null, summary: null };
  const built = buildBody(input, reports, options);
  if (built.errors.length > 0) return { ok: false, errors: built.errors, body: null, summary: null };
  const body = renderMarkdown(input, built.data);
  const prose = checkProse(body, {
    repoDir: options.repoDir,
    reports,
    privateText: built.data.extraNhr.join('\n'),
    // The whole body but for the items generated from the diff; the
    // reviewer's text in it was cleaned when it was rendered.
    proseText: built.data.harnessItems.reduce((text, item) => text.split(item).join(''), body),
  });
  if (prose.length > 0) return { ok: false, errors: prose, body, summary: null };
  return { ok: true, errors: [], body, summary: summarize(built.data) };
}

function printHelp() {
  console.log(`Usage:
  render-pr-body.js --input <pr.json> --out <body.md> [--review-file <report> ...]
      [--reverted <sha> ...] [--base <base>] [--head <ref>] [--repo-dir <dir>]

--input        the model's part (schema ${INPUT_SCHEMA}): prose and gate results.
--review-file  every code-reviewer report of the run (code-review/v1), first
               review first; required in ship and release mode.
--reverted     each cleanup commit reverted after the closing review.
--base         the PR base (required in ship and release mode).

Exit 0: writes the body to --out and prints the summary JSON for the ship
report. Exit 1: "INVALID:" with every problem (nothing written). Exit 2:
usage or file error.`);
}

function main(argv) {
  if (argv.includes('--help') || argv.includes('-h')) {
    printHelp();
    return 0;
  }
  const opts = { reviewFiles: [], reverted: [] };
  try {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      const need = () => {
        if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Error(`${a} needs a value`);
        return argv[++i];
      };
      if (a === '--input') opts.input = need();
      else if (a === '--out') opts.out = need();
      else if (a === '--review-file') opts.reviewFiles.push(need());
      else if (a === '--reverted') opts.reverted.push(need());
      else if (a === '--base') opts.base = need();
      else if (a === '--head') opts.head = need();
      else if (a === '--repo-dir') opts.repoDir = need();
      else throw new Error(`unknown argument ${a}`);
    }
    if (!opts.input) throw new Error('--input is required');
    if (!opts.out) throw new Error('--out is required');
    for (const f of [opts.input, ...opts.reviewFiles]) if (!fs.existsSync(f)) throw new Error(`file not found: ${f}`);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    printHelp();
    return 2;
  }
  let repoDir;
  try {
    repoDir = rr.repoRootOf(opts.repoDir);
  } catch {
    repoDir = opts.repoDir ? path.resolve(opts.repoDir) : null;
  }
  let input;
  try {
    input = JSON.parse(fs.readFileSync(opts.input, 'utf8'));
  } catch (err) {
    console.error(`Error: ${opts.input} is not valid JSON: ${err.message}`);
    return 2;
  }
  const errors = [];
  const reports = [];
  opts.reviewFiles.forEach((file, i) => {
    try {
      const res = rr.loadReport(file, { repoRoot: repoDir });
      if (res.errors.length > 0) errors.push(...res.errors.map((e) => `report ${i + 1} (${file}): ${e}`));
      reports.push(res.report);
    } catch (err) {
      errors.push(`report ${i + 1} (${file}): ${err.message}`);
    }
  });
  if (errors.length === 0) {
    // The same carried-forward rules review-report.js check applies, over the run in order.
    for (let i = 1; i < reports.length; i++) {
      for (const e of rr.checkCarriedForward(reports.slice(0, i), reports[i], opts.reverted)) {
        errors.push(`report ${i + 1} (${opts.reviewFiles[i]}): ${e}`);
      }
    }
  }
  const res = errors.length > 0 ? { ok: false, errors } : renderPrBody(input, reports, { ...opts, repoDir });
  if (!res.ok) {
    console.log(`INVALID: ${res.errors.length} problem(s); nothing written:`);
    for (const e of res.errors) console.log(`- ${e}`);
    return 1;
  }
  fs.writeFileSync(opts.out, res.body);
  console.log(JSON.stringify(res.summary, null, 2));
  return 0;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = {
  INPUT_SCHEMA,
  validateInput,
  buildBody,
  renderMarkdown,
  renderPrBody,
  summarize,
  main,
};
