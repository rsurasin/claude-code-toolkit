#!/usr/bin/env node
'use strict';

const fs = require('node:fs');

const SEVERITY_RANK = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };

const REVIEWING_GATES = [
  'Code review',
  'Code review (built-in)',
  'Security',
  'Security (built-in)',
  'Performance',
  'Docs',
];

const BUILTIN_GATES = new Set([
  'Code review (built-in)',
  'Security (built-in)',
]);

const INAPPLICABLE_ALLOWED_GATES = new Set([
  'Code review (built-in)',
  'Security',
  'Security (built-in)',
  'Performance',
]);

// Must match pr-description/scripts/verify-risk-level.js (checked by sync test)
const INAPPLICABLE_NA_RE =
  /^N\/A\s*(?:(?:—|–|--|-)\s*(?:docs-only|non-code)\s+diff(?:\s+\(no test command\))?|\(\s*(?:docs-only|non-code)\s+diff\s*\))$/i;

const SOURCE_TO_GATE = {
  'code-reviewer': 'Code review',
  '/code-review': 'Code review (built-in)',
  'security-auditor': 'Security',
  'finding-triage': 'Security',
  '/security-review': 'Security (built-in)',
  'perf-audit': 'Performance',
  'doc-sync': 'Docs',
};

const SECURITY_SOURCES = new Set([
  'security-auditor',
  '/security-review',
  'finding-triage',
]);

// Any SECURITY_SOURCES name as a whole word (a leading `/` needs no \b).
const SECURITY_SOURCE_RE = new RegExp(
  [...SECURITY_SOURCES]
    .map((s) => `${/^\w/.test(s) ? '\\b' : ''}${s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\b`)
    .join('|'),
  'i'
);

const REQUIRED_SECTIONS = [
  'Introduced',
  'Existing',
  'Verified',
  'Dropped',
  'Triage changes',
  'Gate verdicts',
  'Gaps',
];

function extractH3Section(markdown, title) {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const headingRe = new RegExp(`^###\\s+${escaped}\\s*$`, 'mi');
  const match = headingRe.exec(markdown);
  if (!match) return null;
  const start = match.index + match[0].length;
  const rest = markdown.slice(start);
  const nextMatch = /^#{1,3}\s+/m.exec(rest);
  return (nextMatch ? rest.slice(0, nextMatch.index) : rest).trim();
}

function getSectionBullets(sectionText, { allowNumbered = false } = {}) {
  if (!sectionText) return { bullets: [], invalidLines: [] };
  const lines = sectionText.split(/\r?\n/);
  const bullets = [];
  const invalidLines = [];
  const itemRe = allowNumbered ? /^(?:-|\*|\d+\.)\s+/ : /^(?:-|\*)\s+/;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (itemRe.test(trimmed)) {
      bullets.push(trimmed);
    } else if (/^\s{2,}/.test(line) && bullets.length > 0) {
      // Wrapped continuation line of the previous bullet
      bullets[bullets.length - 1] += ` ${trimmed}`;
    } else {
      invalidLines.push(trimmed);
    }
  }
  return { bullets, invalidLines };
}

function getSectionEntries(sectionText) {
  if (!sectionText) return [];
  const lines = sectionText.split(/\r?\n/);
  const entries = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^\s{2,}/.test(line) && entries.length > 0 && !/^(?:-|\*|\d+\.)\s+/.test(trimmed)) {
      entries[entries.length - 1] += ` ${trimmed}`;
    } else {
      entries.push(trimmed);
    }
  }
  return entries;
}

function isNoneSection(sectionText) {
  if (!sectionText) return true;
  const lines = sectionText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return true;
  if (lines.length !== 1) return false;
  const cleaned = lines[0]
    .replace(/^(?:-|\*)\s+/, '')
    .replace(/^[*_(]+/, '')
    .replace(/[*_).]+$/, '')
    .trim();
  return /^(?:none|n\/a)(?:\b|$)/i.test(cleaned);
}

function matchesLocation(text, loc) {
  const escaped = loc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![A-Za-z0-9_./-])${escaped}(?![0-9A-Za-z_./-])`).test(text);
}

const DEV_TASKS_LEAK_RE = /\.claude\/dev(?:\/|(?=$|[\s"'`),.:;!?\]}]))/;

/**
 * Parse a single finding bullet line from Introduced, Existing, or Resolved.
 */
function parseFindingBullet(line, sectionName) {
  const errors = [];
  // Format: - **[SEVERITY]** ([security] )?(<sources>) <rest> (also accepts * bullet)
  const m = line.match(
    /^(?:-|\*)\s+\*\*\[(CRITICAL|HIGH|MEDIUM|LOW)\]\*\*\s*(\[security\]\s*)?\(([^)\n]+)\)\s*(.+)$/
  );
  if (!m) {
    errors.push(
      `${sectionName}: invalid finding format (expected "- **[SEVERITY]** [security] (<sources>) ..."): "${line}"`
    );
    return { valid: false, errors };
  }

  const severity = m[1];
  const hasSecurityMarker = Boolean(m[2]);
  const sources = m[3]
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const body = m[4].trim();

  if (sources.length === 0) {
    errors.push(`${sectionName}: finding has empty source list: "${line}"`);
  }
  for (const src of sources) {
    if (!Object.prototype.hasOwnProperty.call(SOURCE_TO_GATE, src)) {
      errors.push(
        `${sectionName}: unknown source "${src}" (expected one of: ${Object.keys(SOURCE_TO_GATE).join(', ')}): "${line}"`
      );
    }
  }

  const hasSecuritySource = sources.some((s) => SECURITY_SOURCES.has(s));
  if (hasSecuritySource && !hasSecurityMarker) {
    errors.push(
      `${sectionName}: finding with security source (${sources.join(', ')}) is missing \`[security]\` marker right after severity: "${line}"`
    );
  }

  const isSecurity = hasSecurityMarker || hasSecuritySource;

  // Extract real file:line or path/to/file.ext references for cross-checking Triage changes.
  // Require either a path separator `/` or a `:LINE` suffix so prose/code tokens like
  // "e.g.", "JSON.parse", or version numbers ("1.0") are never treated as file paths.
  const locations = [];
  const locMatches = body.matchAll(
    /`?((?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z0-9]+(?::\d+(?:-\d+)?)?|[A-Za-z0-9_-]+\.[A-Za-z0-9]+:\d+(?:-\d+)?)`?/g
  );
  for (const lm of locMatches) {
    const candidate = lm[1];
    if (/^\d+(?:\.\d+)+(?::\d+(?:-\d+)?)?$/.test(candidate)) continue;
    locations.push(candidate);
  }

  let callType = null;
  let notContainedTest = null;
  let callReason = null;

  if (sectionName === 'Introduced') {
    // Findings often contain an arrow inside `Failure: <inputs → wrong result>`.
    // Scan arrows from rightmost to leftmost so the trailing call arrow wins,
    // even if a `not contained:` reason also contains an arrow.
    const arrowMatches = [...body.matchAll(/(?:→|->)\s*/g)];
    if (arrowMatches.length === 0) {
      errors.push(
        `Introduced: finding is missing a \`→\` call (must fix | contained | not contained: scope|contract|size — <reason>): "${line}"`
      );
    } else {
      for (let i = arrowMatches.length - 1; i >= 0; i--) {
        const am = arrowMatches[i];
        const candidate = body.slice(am.index + am[0].length).trim();
        if (/^must fix(?:\s*\([^)]*\))?\.?$/i.test(candidate)) {
          callType = 'must fix';
          break;
        }
        if (/^contained(?:\s*\([^)]*\))?\.?$/i.test(candidate)) {
          callType = 'contained';
          break;
        }
        const ncMatch = candidate.match(
          /^not contained:\s*(scope|contract|size)\s*(?:—|--|-)\s*(.+)$/i
        );
        if (ncMatch) {
          callType = 'not contained';
          notContainedTest = ncMatch[1].toLowerCase();
          callReason = ncMatch[2].trim();
          break;
        }
      }
      if (callType === null) {
        const lastArrow = arrowMatches[arrowMatches.length - 1];
        const callText = body.slice(lastArrow.index + lastArrow[0].length).trim();
        errors.push(
          `Introduced: invalid \`→\` call "${callText}" (expected "must fix", "contained", or "not contained: scope|contract|size — <reason>")`
        );
      }
    }
  } else if (sectionName === 'Existing') {
    if (/(?:→|->)\s*(?:must fix|contained|not contained)\b/i.test(body)) {
      errors.push(
        `Existing: existing finding must not carry a \`→\` fix-loop call: "${line}"`
      );
    }
  }

  // Dev-tasks path leak check in non-security reasons
  if (!isSecurity && DEV_TASKS_LEAK_RE.test(body)) {
    errors.push(
      `${sectionName}: finding text must not reference .claude/dev/ paths: "${line}"`
    );
  }

  return {
    valid: errors.length === 0,
    severity,
    isSecurity,
    hasSecurityMarker,
    hasSecuritySource,
    sources,
    body,
    locations,
    callType,
    notContainedTest,
    callReason,
    line,
    errors,
  };
}

/**
 * Parse ### Gate verdicts markdown table.
 */
function parseGateVerdicts(sectionText) {
  const verdicts = {};
  const errors = [];
  if (sectionText === null) {
    errors.push('Missing `### Gate verdicts` section');
    return { verdicts, errors };
  }

  for (const rawLine of sectionText.split(/\r?\n/)) {
    if (!/^\s*\|/.test(rawLine)) continue;
    const cells = rawLine
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim());
    if (cells.length < 2) continue;
    const gate = cells[0];
    if (REVIEWING_GATES.includes(gate)) {
      if (gate in verdicts) {
        errors.push(`Gate verdicts: duplicate row for "${gate}"`);
      }
      verdicts[gate] = cells[1];
    }
  }

  for (const gate of REVIEWING_GATES) {
    if (!(gate in verdicts)) {
      errors.push(`Gate verdicts: missing required row "${gate}"`);
    }
  }

  return { verdicts, errors };
}

/**
 * Validate finding-triage markdown output against all mechanical invariants.
 */
function validateTriage(markdown, options = {}) {
  const mismatches = [];
  const notRunGates = new Set((options.notRun || []).map((g) => g.trim()).filter(Boolean));
  const naGates = new Set((options.na || []).map((g) => g.trim()).filter(Boolean));

  // 1. Header & top-level fields
  if (!/^##\s+Finding Triage\b/m.test(markdown)) {
    mismatches.push('Missing `## Finding Triage` heading');
  }
  if (!/^\*\*Range:\*\*\s*\S/m.test(markdown)) {
    mismatches.push('Missing `**Range:**` metadata line');
  }
  if (!/^\*\*Scope:\*\*\s*\S/m.test(markdown)) {
    mismatches.push('Missing `**Scope:**` metadata line');
  }

  const fixLoopMatch = markdown.match(/^\*\*Fix loop:\*\*\s*(.+)$/m);
  let statedFixLoop = null;
  if (!fixLoopMatch) {
    mismatches.push('Missing `**Fix loop:**` line (expected `REQUIRED (...)` or `NOT REQUIRED`)');
  } else {
    const val = fixLoopMatch[1].trim();
    if (/^REQUIRED\b/.test(val)) {
      statedFixLoop = 'REQUIRED';
    } else if (/^NOT REQUIRED\b/.test(val)) {
      statedFixLoop = 'NOT REQUIRED';
    } else {
      mismatches.push(
        `Invalid \`**Fix loop:**\` value "${val}" (expected "REQUIRED (...)" or "NOT REQUIRED")`
      );
    }
  }

  // 2. Required H3 sections
  const sections = {};
  for (const name of REQUIRED_SECTIONS) {
    const content = extractH3Section(markdown, name);
    if (content === null) {
      mismatches.push(`Missing required section: \`### ${name}\``);
    }
    sections[name] = content;
  }
  const resolvedSection = extractH3Section(markdown, 'Resolved');
  if (options.reTriage && resolvedSection === null) {
    mismatches.push('Re-triage report is missing `### Resolved` section');
  }

  // 3. Parse Introduced, Existing, Resolved findings
  const parseFindings = (sectionText, name) => {
    const found = [];
    if (isNoneSection(sectionText)) return found;
    const { bullets, invalidLines } = getSectionBullets(sectionText);
    for (const bad of invalidLines) {
      mismatches.push(`${name}: unparseable non-bullet line: "${bad}"`);
    }
    for (const bullet of bullets) {
      const parsed = parseFindingBullet(bullet, name);
      mismatches.push(...parsed.errors);
      if (parsed.severity) found.push(parsed);
    }
    return found;
  };
  const introduced = parseFindings(sections['Introduced'], 'Introduced');
  const existing = parseFindings(sections['Existing'], 'Existing');
  const resolved = parseFindings(resolvedSection, 'Resolved');

  // 4. Fix loop threshold consistency
  const critOrHigh = introduced.filter(
    (f) => f.severity === 'CRITICAL' || f.severity === 'HIGH'
  );
  const inScopeMediums = introduced.filter(
    (f) =>
      f.severity === 'MEDIUM' &&
      !(f.callType === 'not contained' && f.notContainedTest === 'scope')
  );
  const expectedFixLoop =
    critOrHigh.length > 0 || inScopeMediums.length >= 2
      ? 'REQUIRED'
      : 'NOT REQUIRED';

  if (statedFixLoop && statedFixLoop !== expectedFixLoop) {
    mismatches.push(
      `Fix loop mismatch: report states "${statedFixLoop}", but Introduced findings (${critOrHigh.length} CRITICAL/HIGH, ${inScopeMediums.length} in-scope MEDIUM) require "${expectedFixLoop}"`
    );
  }

  // Check must-fix calls match threshold rules
  for (const f of critOrHigh) {
    if (f.callType && f.callType !== 'must fix') {
      mismatches.push(
        `Introduced ${f.severity} finding must be marked \`→ must fix\` (found \`→ ${f.callType}\`): "${f.line}"`
      );
    }
  }
  if (inScopeMediums.length >= 2) {
    for (const f of inScopeMediums) {
      if (f.callType && f.callType !== 'must fix') {
        mismatches.push(
          `With ${inScopeMediums.length} in-scope introduced MEDIUMs, each must be marked \`→ must fix\` (found \`→ ${f.callType}\`): "${f.line}"`
        );
      }
    }
  } else if (expectedFixLoop === 'NOT REQUIRED') {
    for (const f of introduced) {
      if (f.callType === 'must fix') {
        mismatches.push(
          `Fix loop is NOT REQUIRED, so introduced ${f.severity} finding should be \`→ contained\` or \`→ not contained\`, not \`→ must fix\`: "${f.line}"`
        );
      }
    }
  }

  // 5. Dropped format checks
  let droppedCodeReviewCount = 0;
  if (!isNoneSection(sections['Dropped'])) {
    const { bullets, invalidLines } = getSectionBullets(sections['Dropped']);
    for (const bad of invalidLines) {
      mismatches.push(`Dropped: unparseable non-bullet line: "${bad}"`);
    }
    for (const bullet of bullets) {
      const content = bullet.replace(/^(?:-|\*)\s+/, '').trim();
      const crMatch = content.match(/^`?\/code-review`?:\s+.+?(?:—|--|-)\s*can't happen:\s*\S/);
      const styleMatch = content.match(
        /^`?style\s*\([^)]+\)`?:\s+.+?(?:—|--|-)\s*no project rule\b/i
      );
      if (crMatch) {
        // crMatch is case-sensitive, so it already requires the exact lowercase "can't happen:"
        droppedCodeReviewCount++;
      } else if (styleMatch) {
        if (/\/code-review/i.test(content)) {
          droppedCodeReviewCount++;
        }
      } else {
        mismatches.push(
          `Dropped: invalid drop entry (must be "/code-review: <candidate> — can't happen: <code>" or "style (<source>): <what> — no project rule"): "${bullet}"`
        );
      }
    }
  }

  // 6. Verified count + optional /code-review candidate accounting
  let verifiedCount = 0;
  if (!isNoneSection(sections['Verified'])) {
    verifiedCount = getSectionEntries(sections['Verified']).length;
  }
  const openCrCount = [...introduced, ...existing].filter((f) =>
    f.sources.includes('/code-review')
  ).length;
  const resolvedCrCount = resolved.filter((f) => f.sources.includes('/code-review')).length;
  if (openCrCount > 0 && verifiedCount < openCrCount) {
    mismatches.push(
      `Verified: ${openCrCount} open /code-review finding(s) in Introduced/Existing, but Verified lists only ${verifiedCount}`
    );
  }
  if (typeof options.codeReviewCandidates === 'number' && options.codeReviewCandidates > 0) {
    // Use max(Verified, open + resolved) + Dropped so:
    // - carried-forward Verified entries on re-triage cannot double-count resolved candidates, AND
    // - multiple /code-review candidates merged into one finding still count via Verified.
    const accounted = Math.max(verifiedCount, openCrCount + resolvedCrCount) + droppedCodeReviewCount;
    if (accounted < options.codeReviewCandidates) {
      mismatches.push(
        `Missing /code-review candidate(s): expected at least ${options.codeReviewCandidates} accounted for across Verified (${verifiedCount}), Introduced/Existing (${openCrCount}), Resolved (${resolvedCrCount}), and Dropped (${droppedCodeReviewCount}), found ${accounted}`
      );
    }
  }

  // 7. Triage changes: every entry touching a security finding must carry [security]
  const allFindings = [...introduced, ...existing, ...resolved];
  const nonSecurityFiles = new Set(
    allFindings
      .filter((f) => !f.isSecurity)
      .flatMap((f) => f.locations.map((l) => l.split(':')[0]))
  );
  const securityLocations = new Set();
  for (const sf of allFindings.filter((f) => f.isSecurity)) {
    for (const loc of sf.locations) {
      securityLocations.add(loc);
      const fileOnly = loc.split(':')[0];
      // Add file path only if no non-security finding shares that exact file path
      if (!nonSecurityFiles.has(fileOnly)) {
        securityLocations.add(fileOnly);
      }
    }
  }

  if (!isNoneSection(sections['Triage changes'])) {
    for (const entry of getSectionEntries(sections['Triage changes'])) {
      const hasSecTag = /\[security\]/i.test(entry);
      const mentionsSecSource = SECURITY_SOURCE_RE.test(entry);
      const mentionsSecLocation = [...securityLocations].some((loc) =>
        matchesLocation(entry, loc)
      );
      if ((mentionsSecSource || mentionsSecLocation) && !hasSecTag) {
        mismatches.push(
          `Triage changes: entry touches a security finding but is missing \`[security]\` marker: "${entry}"`
        );
      }
    }
  }

  // 8. Gate verdicts table validation
  const { verdicts, errors: verdictErrors } = parseGateVerdicts(sections['Gate verdicts']);
  mismatches.push(...verdictErrors);

  // Highest introduced severity per reviewing gate
  const highestByGate = {};
  for (const f of introduced) {
    for (const src of f.sources) {
      const gate = SOURCE_TO_GATE[src];
      if (!gate) continue;
      const prev = highestByGate[gate];
      if (!prev || SEVERITY_RANK[f.severity] > SEVERITY_RANK[prev]) {
        highestByGate[gate] = f.severity;
      }
    }
  }

  for (const gate of REVIEWING_GATES) {
    if (!(gate in verdicts)) continue;
    const rawVerdict = verdicts[gate].trim();
    const expectedSev = highestByGate[gate] || null;
    // "(no test command)" belongs to Tests, never a reviewing gate
    const isInapplicableNA =
      INAPPLICABLE_NA_RE.test(rawVerdict) && !/\(no test command\)$/i.test(rawVerdict);
    const isMissingToolNA =
      !isInapplicableNA && (rawVerdict === 'N/A' || /^N\/A\s*\([^)]+\)$/.test(rawVerdict));

    if (notRunGates.has(gate)) {
      if (!/^NOT RUN\b/.test(rawVerdict)) {
        mismatches.push(
          `Gate verdicts: "${gate}" was recorded NOT RUN, but triage wrote "${rawVerdict}"`
        );
      }
      continue;
    }

    if (naGates.has(gate)) {
      if (!INAPPLICABLE_ALLOWED_GATES.has(gate)) {
        mismatches.push(`Gate verdicts: "${gate}" cannot be N/A`);
        continue;
      }
      // If finding-triage itself raised an introduced finding naming this gate
      // (e.g. steering text in a doc file naming Security), fall through to the
      // ISSUES check instead of forcing N/A.
      if (!expectedSev) {
        if (BUILTIN_GATES.has(gate)) {
          if (!isMissingToolNA && !isInapplicableNA) {
            mismatches.push(
              `Gate verdicts: "${gate}" was recorded N/A, but triage wrote "${rawVerdict}"`
            );
          }
        } else if (!isInapplicableNA) {
          if (isMissingToolNA || /^N\/A\b/.test(rawVerdict)) {
            mismatches.push(
              `Gate verdicts: "${gate}" cannot use bare N/A (expected "N/A — docs-only diff" for inapplicable surface, or NOT RUN)`
            );
          } else {
            mismatches.push(
              `Gate verdicts: "${gate}" was recorded N/A, but triage wrote "${rawVerdict}"`
            );
          }
        }
        continue;
      }
    }

    const issuesMatch = rawVerdict.match(/^ISSUES\s*\((LOW|MEDIUM|HIGH|CRITICAL)\)$/);
    const isPass = rawVerdict === 'PASS';
    const isNotRun = /^NOT RUN\b/.test(rawVerdict);

    if (isInapplicableNA && !INAPPLICABLE_ALLOWED_GATES.has(gate)) {
      mismatches.push(
        `Gate verdicts: "${gate}" cannot be N/A — docs-only diff (must run even on docs-only diffs)`
      );
      continue;
    }

    // Only ship mode, from diff-info's gate scope, decides a gate is
    // inapplicable; triage cannot introduce one.
    if (isInapplicableNA && !naGates.has(gate)) {
      mismatches.push(
        `Gate verdicts: "${gate}" is N/A — docs-only diff, but ship mode did not record it N/A (--na)`
      );
      continue;
    }

    if (!isInapplicableNA && /^N\/A\b/.test(rawVerdict) && !BUILTIN_GATES.has(gate)) {
      mismatches.push(
        `Gate verdicts: "${gate}" cannot be N/A (use NOT RUN, or "N/A — docs-only diff" when applicable)`
      );
      continue;
    }

    if (!issuesMatch && !isPass && !isNotRun && !isMissingToolNA && !isInapplicableNA) {
      mismatches.push(
        `Gate verdicts: invalid verdict "${rawVerdict}" for "${gate}"`
      );
      continue;
    }

    if (expectedSev) {
      if (!issuesMatch) {
        mismatches.push(
          `Gate verdicts: "${gate}" has introduced ${expectedSev} finding(s), so row must be "ISSUES (${expectedSev})", not "${rawVerdict}"`
        );
      } else if (SEVERITY_RANK[issuesMatch[1]] < SEVERITY_RANK[expectedSev]) {
        mismatches.push(
          `Gate verdicts: "${gate}" reads "ISSUES (${issuesMatch[1]})", which is lower than its highest introduced finding (${expectedSev})`
        );
      }
    } else if (issuesMatch) {
      mismatches.push(
        `Gate verdicts: "${gate}" reads "${rawVerdict}", but no Introduced finding names that gate (should be PASS)`
      );
    }
  }

  return {
    ok: mismatches.length === 0,
    expectedFixLoop,
    statedFixLoop,
    introducedCount: introduced.length,
    existingCount: existing.length,
    resolvedCount: resolved.length,
    verdicts,
    mismatches,
  };
}

function parseCliArgs(argv) {
  const opts = {
    triageFile: null,
    notRun: [],
    na: [],
    reTriage: false,
    codeReviewCandidates: null,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--triage-file') {
      opts.triageFile = argv[++i];
    } else if (arg === '--not-run') {
      opts.notRun.push(...(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean));
    } else if (arg === '--na') {
      opts.na.push(...(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean));
    } else if (arg === '--re-triage') {
      opts.reTriage = true;
    } else if (arg === '--code-review-candidates') {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isNaN(n) || n < 0) {
        throw new Error('--code-review-candidates expects a non-negative integer');
      }
      opts.codeReviewCandidates = n;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function printHelp() {
  console.log(`Usage:
  node validate-triage.js --triage-file <path> [options]

Options:
  --triage-file <path>            Path to finding-triage report (use "-" for stdin)
  --not-run "<gate1,gate2>"       Gates recorded NOT RUN that triage must preserve
  --na "<gate1,gate2>"            Gates recorded N/A (unavailable built-ins or docs-only inapplicable gates) that triage must preserve
  --code-review-candidates <n>    Expected count of /code-review candidates to account for
  --re-triage                     Require ### Resolved section
  --json                          Print JSON output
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

  if (opts.help || !opts.triageFile) {
    printHelp();
    return opts.help ? 0 : 2;
  }

  let content;
  if (opts.triageFile === '-') {
    content = fs.readFileSync(0, 'utf8');
  } else {
    if (!fs.existsSync(opts.triageFile)) {
      console.error(`Error: file not found: ${opts.triageFile}`);
      return 2;
    }
    content = fs.readFileSync(opts.triageFile, 'utf8');
  }

  const res = validateTriage(content, opts);
  if (opts.json) {
    console.log(JSON.stringify(res, null, 2));
  } else if (res.ok) {
    console.log(
      `OK: triage report passed mechanical checks (Fix loop: ${res.expectedFixLoop}, ${res.introducedCount} introduced, ${res.existingCount} existing)`
    );
  } else {
    console.log(`MISMATCH: ${res.mismatches.length} triage invariant violation(s):`);
    for (const m of res.mismatches) {
      console.log(`- ${m}`);
    }
  }
  return res.ok ? 0 : 1;
}

if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}

module.exports = {
  SEVERITY_RANK,
  REVIEWING_GATES,
  BUILTIN_GATES,
  INAPPLICABLE_ALLOWED_GATES,
  INAPPLICABLE_NA_RE,
  SOURCE_TO_GATE,
  SECURITY_SOURCES,
  validateTriage,
  parseFindingBullet,
  parseGateVerdicts,
  main,
};
