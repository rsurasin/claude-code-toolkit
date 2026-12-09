#!/usr/bin/env node
'use strict';

const fs = require('node:fs');

const DIMENSIONS = [
  'Tests',
  'Runtime verification',
  'Code review',
  'Code review (built-in)',
  'Security',
  'Security (built-in)',
  'Performance',
  'Docs',
];

const BUILTIN_DIMENSIONS = new Set([
  'Code review (built-in)',
  'Security (built-in)',
]);

const INAPPLICABLE_ALLOWED_DIMENSIONS = new Set([
  'Tests',
  'Runtime verification',
  'Code review (built-in)',
  'Security',
  'Security (built-in)',
  'Performance',
]);

// Matches inapplicable-surface N/A on pure docs-only / non-code diffs, in
// exactly the contract forms and no free text: "N/A — docs-only diff",
// "N/A — non-code diff", either with " (no test command)" (Tests only;
// parseResult and validate-triage reject it on any other gate), or
// "N/A (docs-only diff)". Any dash may be —, –, --, or -.
const INAPPLICABLE_NA_RE =
  /^N\/A\s*(?:(?:—|–|--|-)\s*(?:docs-only|non-code)\s+diff(?:\s+\(no test command\))?|\(\s*(?:docs-only|non-code)\s+diff\s*\))$/i;

const SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const SEVERITY_RANK = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };

// CLI flag -> computeRiskLevel boolean input, shared by both CLIs in this skill.
const RISK_FLAGS = {
  '--failing-tests': 'failingTests',
  '--skipped-gates': 'skippedGates',
  '--serious-perf-regression': 'seriousPerfRegression',
  '--outside-ship-mode': 'outsideShipMode',
  '--existing-critical-security': 'existingCriticalSecurity',
};

const VALID_RISK_LEVELS = new Set([
  'LOW',
  'MEDIUM',
  'HIGH (unverified)',
  'HIGH (findings)',
  'HIGH (findings, unverified)',
  'CRITICAL',
]);

/**
 * Parse a normalized gate result string.
 * Allowed: PASS, NOT RUN, N/A (missing-tool, built-in only),
 * N/A — docs-only diff / N/A — non-code diff (inapplicable surface,
 * INAPPLICABLE_ALLOWED_DIMENSIONS only), ISSUES (LOW|MEDIUM|HIGH|CRITICAL).
 */
function parseResult(raw, dimension) {
  if (typeof raw !== 'string') {
    return { valid: false, error: `Missing result for "${dimension}"` };
  }
  const trimmed = raw.trim();
  if (trimmed === 'PASS') {
    return { valid: true, status: 'PASS', inapplicable: false, severity: null, raw: trimmed };
  }
  if (trimmed === 'NOT RUN' || /^NOT RUN\s*\([^)]+\)$/.test(trimmed)) {
    return { valid: true, status: 'NOT RUN', inapplicable: false, severity: null, raw: trimmed };
  }
  if (INAPPLICABLE_NA_RE.test(trimmed)) {
    if (!INAPPLICABLE_ALLOWED_DIMENSIONS.has(dimension)) {
      return {
        valid: false,
        error: `"${dimension}" cannot be N/A — docs-only diff (must run even on docs-only diffs)`,
      };
    }
    if (dimension !== 'Tests' && /\(no test command\)$/i.test(trimmed)) {
      return {
        valid: false,
        error: `"${dimension}" cannot use "(no test command)": only Tests can`,
      };
    }
    return {
      valid: true,
      status: 'N/A',
      inapplicable: true,
      severity: null,
      raw: trimmed,
    };
  }
  if (trimmed === 'N/A' || /^N\/A\s*\([^)]+\)$/.test(trimmed)) {
    if (!BUILTIN_DIMENSIONS.has(dimension)) {
      return {
        valid: false,
        error: `"${dimension}" cannot be N/A (only built-in gates allow missing-tool N/A; use NOT RUN, or N/A — docs-only diff when applicable)`,
      };
    }
    return {
      valid: true,
      status: 'N/A',
      inapplicable: false,
      severity: null,
      raw: trimmed,
    };
  }
  const issuesMatch = trimmed.match(/^ISSUES\s*\((LOW|MEDIUM|HIGH|CRITICAL)\)$/);
  if (issuesMatch) {
    return {
      valid: true,
      status: 'ISSUES',
      inapplicable: false,
      severity: issuesMatch[1],
      raw: trimmed,
    };
  }
  return {
    valid: false,
    error: `Invalid result for "${dimension}" (expected PASS, ISSUES (LOW|MEDIUM|HIGH|CRITICAL), NOT RUN${BUILTIN_DIMENSIONS.has(dimension) ? ', N/A' : ''}${INAPPLICABLE_ALLOWED_DIMENSIONS.has(dimension) ? ', or N/A — docs-only diff' : ''})`,
  };
}

function reversibilityError(rev) {
  return `Invalid reversibility "${rev}" (expected "two-way" or "one-way")`;
}

/**
 * Extract the content under a markdown heading of the given level, up to the
 * next heading of the same or higher level. Returns null if the heading is absent.
 */
function extractSection(markdown, level, title) {
  const prefix = '#'.repeat(level);
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const headingRe = new RegExp(`^${prefix}\\s+${escaped}\\s*$`, 'mi');
  const match = headingRe.exec(markdown);
  if (!match) return null;
  const start = match.index + match[0].length;
  const rest = markdown.slice(start);
  const nextRe = new RegExp(`^#{1,${level}}\\s+`, 'm');
  const nextMatch = nextRe.exec(rest);
  return (nextMatch ? rest.slice(0, nextMatch.index) : rest).trim();
}

/**
 * Compute exact Risk Level and qualifier from the pr-description rubric.
 *
 * @param {object} input
 * @param {Record<string, string>} input.gates - map of exact dimension name -> normalized result
 * @param {'two-way'|'one-way'} input.reversibility
 * @param {string[]} [input.unresolvedSeverities] - extra unresolved introduced finding severities (e.g. from Unresolved findings list)
 * @param {boolean} [input.failingTests]
 * @param {boolean} [input.skippedGates]
 * @param {boolean} [input.seriousPerfRegression]
 * @param {boolean} [input.outsideShipMode]
 * @param {boolean} [input.existingCriticalSecurity]
 * @returns {{ ok: boolean, level: string|null, floors: string[], errors: string[] }}
 */
function computeRiskLevel(input) {
  const errors = [];
  const gates = input.gates || {};
  const rev = input.reversibility;
  if (rev !== 'two-way' && rev !== 'one-way') {
    errors.push(reversibilityError(rev));
  }

  const parsed = {};
  for (const dim of DIMENSIONS) {
    if (!(dim in gates)) {
      errors.push(`Missing required dimension row: "${dim}"`);
      continue;
    }
    const res = parseResult(gates[dim], dim);
    if (!res.valid) {
      errors.push(res.error);
    } else {
      parsed[dim] = res;
    }
  }

  if (errors.length > 0) {
    return { ok: false, level: null, floors: [], errors };
  }

  const isInapplicable = (dim) =>
    parsed[dim].status === 'N/A' && Boolean(parsed[dim].inapplicable);
  const isGap = (dim) =>
    parsed[dim].status === 'NOT RUN' ||
    (parsed[dim].status === 'N/A' && !parsed[dim].inapplicable);
  const ran = (dim) =>
    parsed[dim].status === 'PASS' || parsed[dim].status === 'ISSUES';

  const gapDims = DIMENSIONS.filter(isGap);
  const applicableDims = DIMENSIONS.filter((d) => !isInapplicable(d));
  const anyGap = gapDims.length > 0;
  const allNoEvidence = applicableDims.length > 0 && applicableDims.every(isGap);
  const testsGap = isGap('Tests');
  const securityGap = isGap('Security');
  const bothCodeReviewsGap = !ran('Code review') && !ran('Code review (built-in)');
  const significantGap = testsGap || securityGap || bothCodeReviewsGap;

  const extraSevs = (input.unresolvedSeverities || [])
    .map((s) => String(s).trim().toUpperCase())
    .filter((s) => SEVERITIES.includes(s));

  const tableSeverities = DIMENSIONS
    .filter((d) => parsed[d].status === 'ISSUES')
    .map((d) => ({ dim: d, severity: parsed[d].severity }));

  const testsFailing = Boolean(input.failingTests) || parsed['Tests'].status === 'ISSUES';
  const hasCriticalInTable = tableSeverities.some((x) => x.severity === 'CRITICAL');
  const hasCriticalInExtra = extraSevs.includes('CRITICAL');
  const hasCriticalFinding =
    hasCriticalInTable ||
    hasCriticalInExtra ||
    testsFailing ||
    Boolean(input.seriousPerfRegression) ||
    (Boolean(input.outsideShipMode) && Boolean(input.existingCriticalSecurity));

  const nonTestSeverities = [
    ...tableSeverities.filter((x) => x.dim !== 'Tests').map((x) => x.severity),
    ...extraSevs,
  ];
  const hasMediumOrHigh = nonTestSeverities.some((s) => s === 'MEDIUM' || s === 'HIGH');
  const hasLow = nonTestSeverities.some((s) => s === 'LOW');
  const hasAnyFinding = hasCriticalFinding || hasMediumOrHigh || hasLow;

  const floors = [];
  const oneWay = rev === 'one-way';

  const oneWayNoEvidence = oneWay && allNoEvidence && !hasAnyFinding;
  const oneWayCritical = oneWay && (anyGap || hasAnyFinding) && !oneWayNoEvidence;

  if (input.skippedGates) floors.push('gates skipped in ship mode -> CRITICAL');
  if (testsFailing) floors.push('failing tests -> CRITICAL');
  if (hasCriticalInTable || hasCriticalInExtra) floors.push('introduced CRITICAL finding -> CRITICAL');
  if (input.seriousPerfRegression) floors.push('serious performance regression -> CRITICAL');
  if (input.outsideShipMode && input.existingCriticalSecurity) {
    floors.push('CRITICAL security finding outside ship mode -> CRITICAL');
  }
  if (oneWayCritical) {
    floors.push('one-way door combined with gaps or findings -> CRITICAL');
  }
  if (oneWayNoEvidence) {
    floors.push('one-way door with all dimensions NOT RUN/N/A (no verification evidence) -> HIGH (unverified)');
  }
  if (oneWay && !anyGap && !hasAnyFinding) {
    floors.push('one-way door with clean checks -> HIGH (unverified)');
  }
  if (testsGap) floors.push('Tests NOT RUN -> at best HIGH (unverified)');
  if (securityGap) floors.push('Security NOT RUN -> at best HIGH (unverified)');
  if (bothCodeReviewsGap) {
    floors.push('Code review and Code review (built-in) both NOT RUN/N/A -> at best HIGH (unverified)');
  }
  if (hasMediumOrHigh) floors.push('unresolved MEDIUM/HIGH findings -> at best HIGH (findings)');
  if (anyGap && !significantGap) {
    floors.push(`minor verification gap (${gapDims.join(', ')}) -> at best MEDIUM`);
  }
  if (hasLow && !hasMediumOrHigh && !hasCriticalFinding) {
    floors.push('unresolved LOW findings -> at best MEDIUM');
  }

  let level;
  if (
    input.skippedGates ||
    hasCriticalFinding ||
    oneWayCritical
  ) {
    level = 'CRITICAL';
  } else {
    const highFromUnverified = significantGap || oneWay;
    const highFromFindings = hasMediumOrHigh;
    if (highFromFindings && highFromUnverified) {
      level = 'HIGH (findings, unverified)';
    } else if (highFromFindings) {
      level = 'HIGH (findings)';
    } else if (highFromUnverified) {
      level = 'HIGH (unverified)';
    } else if (anyGap || hasLow) {
      level = 'MEDIUM';
    } else {
      level = 'LOW';
    }
  }

  return { ok: true, level, floors, errors: [] };
}

/**
 * Extract only the lines belonging to the `### Unresolved findings` list,
 * stopping before any free-form reviewer notes paragraph that follows a blank
 * line (as invited by the pr-description template).
 */
function extractUnresolvedBlockLines(sectionText) {
  if (sectionText === null || sectionText === undefined) return [];
  const rawLines = sectionText.split(/\r?\n/);

  // Skip leading blank lines
  let i = 0;
  while (i < rawLines.length && rawLines[i].trim() === '') i++;
  if (i >= rawLines.length) return [];

  const isBullet = (s) => /^(?:-|\*)\s+/.test(s);

  // Treat `### Unresolved findings` as a tight list ending at the first blank
  // line so a following existing-findings block or free-form notes paragraph
  // (even with `- [SEV]` bullets) is never miscounted as unresolved.
  const out = [];
  while (i < rawLines.length && rawLines[i].trim() !== '') {
    const trimmed = rawLines[i].trim();
    if (!isBullet(trimmed) && out.length > 0 && isBullet(out[out.length - 1])) {
      out[out.length - 1] += ` ${trimmed}`;
    } else {
      out.push(trimmed);
    }
    i++;
  }
  return out;
}

/**
 * Extract Risk Assessment block (stated level, reversibility, 8 gate rows) and
 * unresolved finding severities from a PR description markdown document.
 */
function parsePrBodyRisk(markdown) {
  const errors = [];

  // Stated Risk Level (never retain invalid raw text, which could contain secrets)
  const levelMatch = markdown.match(/^\*\*Risk Level:\s*([^*\n]+?)\*\*\s*$/m);
  const rawStatedLevel = levelMatch ? levelMatch[1].trim() : null;
  let statedLevel = null;
  if (!rawStatedLevel) {
    errors.push('Missing `**Risk Level: <LEVEL>**` line');
  } else if (!VALID_RISK_LEVELS.has(rawStatedLevel)) {
    errors.push(
      `Invalid Risk Level (expected one of: ${[...VALID_RISK_LEVELS].join(', ')})`
    );
  } else {
    statedLevel = rawStatedLevel;
  }

  // Reversibility
  const revMatch = markdown.match(/^\*\*Reversibility:\*\*\s*(.+)$/m);
  let reversibility = null;
  if (!revMatch) {
    errors.push('Missing `**Reversibility:**` line');
  } else {
    const revText = revMatch[1].trim();
    if (/^two-way door\b/i.test(revText)) {
      reversibility = 'two-way';
    } else if (/^one-way door\b/i.test(revText)) {
      reversibility = 'one-way';
    } else {
      errors.push(
        'Could not determine reversibility (line must start with "Two-way door" or "One-way door")'
      );
    }
  }

  // 8-row gate table inside ## Risk Assessment (whole body if the heading is missing)
  const riskSection = extractSection(markdown, 2, 'Risk Assessment') ?? markdown;

  const gates = {};
  const duplicateDims = [];
  const tableLines = riskSection.split(/\r?\n/);
  for (const line of tableLines) {
    if (!/^\s*\|/.test(line)) continue;
    const cells = line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim());
    if (cells.length < 3) continue;
    const dim = cells[0];
    if (DIMENSIONS.includes(dim)) {
      if (dim in gates) {
        duplicateDims.push(dim);
      }
      gates[dim] = cells[2];
    }
  }
  for (const d of duplicateDims) {
    errors.push(`Duplicate dimension row in Risk Assessment table: "${d}"`);
  }

  // Extract unresolved finding severities from ### Unresolved findings
  const unresolvedSeverities = [];
  const unresSection = extractSection(markdown, 3, 'Unresolved findings');
  for (const line of extractUnresolvedBlockLines(unresSection)) {
    const m = line.match(/^(?:-|\*)\s+\[(LOW|MEDIUM|HIGH|CRITICAL)\]\s+\(/);
    if (m) {
      unresolvedSeverities.push(m[1]);
    }
  }

  return {
    statedLevel,
    reversibility,
    gates,
    unresolvedSeverities,
    errors,
  };
}

/**
 * Parse a PR body's Risk Assessment, compute the rubric level from it, and
 * check the stated level against it.
 *
 * @param {string} markdown
 * @param {object} [flags] - RISK_FLAGS inputs plus optional extra unresolvedSeverities
 * @returns {{ parsed: object, computed: object, errors: string[] }}
 */
function verifyPrBodyRisk(markdown, flags = {}) {
  const parsed = parsePrBodyRisk(markdown);
  const computed = computeRiskLevel({
    ...flags,
    gates: parsed.gates,
    reversibility: parsed.reversibility,
    unresolvedSeverities: [...parsed.unresolvedSeverities, ...(flags.unresolvedSeverities || [])],
  });
  // parsePrBodyRisk already reported a missing or unreadable Reversibility line.
  const skip = parsed.reversibility === null ? reversibilityError(null) : null;
  const errors = [...parsed.errors, ...computed.errors.filter((e) => e !== skip)];
  if (
    computed.ok &&
    parsed.statedLevel &&
    parsed.statedLevel !== computed.level
  ) {
    errors.push(
      `Risk Level mismatch: PR states "${parsed.statedLevel}", but rubric computes "${computed.level}"`
    );
  }
  return { parsed, computed, errors };
}

function parseCliArgs(argv) {
  const opts = {
    bodyFile: null,
    reversibility: null,
    gates: {},
    unresolvedSeverities: [],
    json: false,
    help: false,
  };
  for (const key of Object.values(RISK_FLAGS)) opts[key] = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--body-file') {
      opts.bodyFile = argv[++i];
    } else if (arg === '--reversibility') {
      opts.reversibility = argv[++i];
    } else if (arg === '--gate') {
      const pair = argv[++i] || '';
      const eqIdx = pair.indexOf('=');
      if (eqIdx === -1) {
        throw new Error(`--gate expects "Dimension=Result", got "${pair}"`);
      }
      const dim = pair.slice(0, eqIdx).trim();
      const val = pair.slice(eqIdx + 1).trim();
      opts.gates[dim] = val;
    } else if (arg === '--unresolved') {
      const val = (argv[++i] || '').trim();
      if (val) {
        opts.unresolvedSeverities.push(...val.split(',').map((s) => s.trim()).filter(Boolean));
      }
    } else if (Object.prototype.hasOwnProperty.call(RISK_FLAGS, arg)) {
      opts[RISK_FLAGS[arg]] = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function printHelp() {
  console.log(`Usage:
  # Verify a drafted PR description's Risk Level against its table & reversibility:
  node verify-risk-level.js --body-file <path> [flags]

  # Compute Risk Level directly from gate results:
  node verify-risk-level.js --reversibility two-way|one-way \\
    --gate "Tests=PASS" --gate "Runtime verification=NOT RUN" \\
    --gate "Code review=PASS" --gate "Code review (built-in)=PASS" \\
    --gate "Security=PASS" --gate "Security (built-in)=N/A" \\
    --gate "Performance=PASS" --gate "Docs=PASS" [flags]

An inapplicable "N/A — docs-only diff" result is taken as given here; run
check-pr-body.js --base <ref> to verify the diff really is docs-only.

Flags:
  --unresolved <LOW,MEDIUM,...>  Additional unresolved introduced finding severities
  --failing-tests                Force failing-tests CRITICAL floor
  --skipped-gates                User chose to skip gates in ship mode (CRITICAL)
  --serious-perf-regression      Serious performance regression (CRITICAL)
  --outside-ship-mode            Standalone mode (any CRITICAL security finding -> CRITICAL)
  --existing-critical-security   Existing CRITICAL security finding present
  --json                         Print machine-readable JSON output
`);
}

function main(argv) {
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    return 2;
  }

  if (opts.help || (!opts.bodyFile && !opts.reversibility && Object.keys(opts.gates).length === 0)) {
    printHelp();
    return opts.help ? 0 : 2;
  }

  if (opts.bodyFile) {
    if (!fs.existsSync(opts.bodyFile)) {
      console.error(`Error: file not found: ${opts.bodyFile}`);
      return 2;
    }
    const content = fs.readFileSync(opts.bodyFile, 'utf8');
    const { parsed, computed, errors } = verifyPrBodyRisk(content, opts);

    const ok = errors.length === 0;
    const result = {
      ok,
      statedLevel: parsed.statedLevel,
      computedLevel: computed.level,
      floors: computed.floors,
      errors,
    };

    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
    } else if (ok) {
      console.log(`OK: Risk Level is ${computed.level}`);
      if (computed.floors.length > 0) {
        console.log(`Floors applied: ${computed.floors.join('; ')}`);
      }
    } else {
      console.log(`FAIL: Risk Level verification failed`);
      if (computed.level) {
        console.log(`Computed Risk Level: ${computed.level}`);
      }
      for (const err of errors) {
        console.log(`- ${err}`);
      }
    }
    return ok ? 0 : 1;
  }

  const computed = computeRiskLevel(opts);

  if (opts.json) {
    console.log(JSON.stringify(computed, null, 2));
  } else if (computed.ok) {
    console.log(`Risk Level: ${computed.level}`);
    if (computed.floors.length > 0) {
      console.log(`Floors applied: ${computed.floors.join('; ')}`);
    }
  } else {
    console.log('FAIL: Could not compute Risk Level');
    for (const err of computed.errors) {
      console.log(`- ${err}`);
    }
  }
  return computed.ok ? 0 : 1;
}

if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}

module.exports = {
  DIMENSIONS,
  BUILTIN_DIMENSIONS,
  INAPPLICABLE_ALLOWED_DIMENSIONS,
  INAPPLICABLE_NA_RE,
  SEVERITIES,
  SEVERITY_RANK,
  VALID_RISK_LEVELS,
  RISK_FLAGS,
  parseResult,
  computeRiskLevel,
  extractSection,
  extractUnresolvedBlockLines,
  parsePrBodyRisk,
  verifyPrBodyRisk,
  main,
};
