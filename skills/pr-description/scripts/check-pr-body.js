#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  DIMENSIONS,
  SEVERITY_RANK,
  computeRiskLevel,
  extractUnresolvedBlockLines,
  parsePrBodyRisk,
} = require('./verify-risk-level');

const SECRET_KEY_RE = /(TOKEN|KEY|SECRET|PASS|AUTH|DSN)/i;

const SKIP_ENV_FILES = new Set([
  '.env.example',
  '.env.sample',
  '.env.template',
  '.env.dist',
]);

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'vendor',
  'dist',
  'build',
  'target',
  '__pycache__',
  '.next',
  '.nuxt',
]);

const MIN_ENV_SECRET_LEN = 8;

const PLACEHOLDER_VALUE_RE =
  /^(?:<[^>]+>|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|\*{3,}|\.{3,}|redacted|changeme|placeholder|example|dummy|none|null|true|false|test|testing|postgres|postgresql|password|secret|localhost|local|dev|development|admin|root|guest|12345678|123456789|1234567890)$/i;

const SECRET_PATTERNS = [
  { name: 'OpenAI/Stripe-style secret key (sk-)', re: /\bsk(?:_live|_test)?-[A-Za-z0-9_-]{6,}\b/ },
  { name: 'Stripe live key (sk_live_)', re: /\bsk_live_[A-Za-z0-9_-]{6,}\b/ },
  { name: 'GitHub token (ghp_/gho_/ghu_/ghs_/ghr_)', re: /\bgh[pousr]_[A-Za-z0-9]{10,}\b/ },
  { name: 'GitHub fine-grained PAT (github_pat_)', re: /\bgithub_pat_[A-Za-z0-9_]{10,}\b/ },
  { name: 'GitLab PAT (glpat-)', re: /\bglpat-[A-Za-z0-9_-]{8,}\b/ },
  { name: 'Slack token (xox*)', re: /\bxox[baprs]-[A-Za-z0-9-]{8,}\b/ },
  { name: 'Google API key (AIza)', re: /\bAIza[0-9A-Za-z_-]{20,}\b/ },
  { name: 'AWS access key (AKIA)', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'JWT (eyJ...)', re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?\b/ },
  { name: 'Private key block (-----BEGIN)', re: /-----BEGIN\s+(?:[A-Z0-9 ]+\s+)?PRIVATE KEY-----/ },
];

const SOURCE_TO_GATE = {
  'code-reviewer': 'Code review',
  '/code-review': 'Code review (built-in)',
  'security-auditor': 'Security',
  'finding-triage': 'Security',
  '/security-review': 'Security (built-in)',
  'perf-audit': 'Performance',
  'doc-sync': 'Docs',
};

const REVIEWING_GATES = new Set([
  'Code review',
  'Code review (built-in)',
  'Security',
  'Security (built-in)',
  'Performance',
  'Docs',
]);

const SECURITY_SOURCES = new Set([
  'security-auditor',
  '/security-review',
  'finding-triage',
]);

const ALLOWED_UNRESOLVED_REASON_RE =
  /(?:not contained:\s*(?:scope|contract|size)\s*(?:—|--|-)|awaiting author decision|author chose to proceed|stopped after 2 fix rounds|cleanup fix not confirmed|found by the closing review|no change recommended by triage\s*(?:—|--|-)|not attempted:\s*run stopped at|release shipped without a fix PR)/i;

const REQUIRED_SECTIONS = [
  'Summary',
  'Risk Assessment',
  'Changes',
  'Testing',
  'Screenshots / Output',
  'Notes for Reviewers',
  'Checklist',
];

/**
 * Determine whether a repo-relative file path is a harness file per
 * pr-description / ship-mode Step 5.
 */
function isHarnessFile(relPath) {
  const norm = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  const base = path.posix.basename(norm);

  // Agent instruction files at any depth
  if (
    base === 'AGENTS.md' ||
    base === 'AGENTS.override.md' ||
    base === 'CLAUDE.md' ||
    base === 'CLAUDE.local.md' ||
    base === 'GEMINI.md' ||
    base === '.cursorrules' ||
    base === '.windsurfrules' ||
    base === '.clinerules'
  ) {
    return true;
  }

  // Copilot instructions
  if (
    norm === '.github/copilot-instructions.md' ||
    norm.startsWith('.github/instructions/')
  ) {
    return true;
  }

  // Everything under .agents/, .claude/, .gemini/, .cursor/
  if (
    norm.startsWith('.agents/') ||
    norm.startsWith('.claude/') ||
    norm.startsWith('.gemini/') ||
    norm.startsWith('.cursor/')
  ) {
    return true;
  }

  // Common lint config files (at any depth)
  if (
    /^\.eslintrc(?:\..+)?$/.test(base) ||
    /^eslint\.config\.(?:js|cjs|mjs|ts|cts|mts)$/.test(base) ||
    /^\.prettierrc(?:\..+)?$/.test(base) ||
    /^prettier\.config\.(?:js|cjs|mjs|ts)$/.test(base) ||
    /^biome\.jsonc?$/.test(base) ||
    /^ruff\.toml$/.test(base) ||
    /^\.ruff\.toml$/.test(base) ||
    /^\.flake8$/.test(base) ||
    /^\.pylintrc$/.test(base) ||
    /^\.rubocop\.ya?ml$/.test(base) ||
    /^\.golangci\.ya?ml$/.test(base) ||
    /^\.shellcheckrc$/.test(base) ||
    /^\.markdownlint(?:\..+)?$/.test(base) ||
    /^\.stylelintrc(?:\..+)?$/.test(base) ||
    /^stylelint\.config\.(?:js|cjs|mjs)$/.test(base) ||
    /^\.editorconfig$/.test(base)
  ) {
    return true;
  }

  return false;
}

/**
 * Find .env* files in repoDir (skipping example/sample/template and large/git/worktree dirs).
 */
function findEnvFiles(repoDir, maxDepth = 4) {
  const results = [];
  function walk(dir, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        // Skip .claude/worktrees
        const rel = path.relative(repoDir, full).replace(/\\/g, '/');
        if (rel === '.claude/worktrees' || rel.startsWith('.claude/worktrees/')) continue;
        walk(full, depth + 1);
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        if (entry.name === '.env' || entry.name.startsWith('.env.') || entry.name === '.envrc') {
          if (SKIP_ENV_FILES.has(entry.name.toLowerCase())) continue;
          if (entry.isSymbolicLink()) {
            try {
              if (!fs.statSync(full).isFile()) continue;
            } catch {
              continue;
            }
          }
          results.push(full);
        }
      }
    }
  }
  walk(repoDir, 0);
  return results;
}

/**
 * Parse secret-like key/value pairs from a .env file.
 * Values are kept in memory only and NEVER printed.
 */
function extractEnvSecrets(envFilePath) {
  const secrets = [];
  let raw;
  try {
    raw = fs.readFileSync(envFilePath, 'utf8');
  } catch {
    return secrets;
  }
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const withoutExport = trimmed.replace(/^export\s+/, '');
    const eqIdx = withoutExport.indexOf('=');
    if (eqIdx === -1) continue;
    const key = withoutExport.slice(0, eqIdx).trim();
    if (!SECRET_KEY_RE.test(key)) continue;
    let val = withoutExport.slice(eqIdx + 1).trim();
    // Unwrap quoted values (even with a trailing `# comment`) or strip unquoted inline comment
    const doubleQuoted = val.match(/^"([^"]*)"(?:\s+#.*)?$/);
    const singleQuoted = val.match(/^'([^']*)'(?:\s+#.*)?$/);
    if (doubleQuoted) {
      val = doubleQuoted[1];
    } else if (singleQuoted) {
      val = singleQuoted[1];
    } else {
      val = val.replace(/\s+#.*$/, '').trim();
    }
    if (val.length < MIN_ENV_SECRET_LEN) continue;
    if (PLACEHOLDER_VALUE_RE.test(val)) continue;
    secrets.push({ key, value: val });
  }
  return secrets;
}

function isPlaceholderToken(token) {
  const t = token.trim().replace(/^["'`]|["'`,;.)]+$/g, '');
  if (!t) return true;
  if (PLACEHOLDER_VALUE_RE.test(t)) return true;
  if (/^<[^>]+>$/.test(t)) return true;
  if (/^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/.test(t)) return true;
  if (/^(?:your[_-]|my[_-]|fake[_-]|dummy[_-]|sample[_-]|example[_-])/i.test(t)) return true;
  return false;
}

/**
 * Scan markdown text for .env* values and secret patterns without ever echoing secret values.
 */
function scanForSecrets(markdown, repoDir) {
  const issues = [];
  const lines = markdown.split(/\r?\n/);

  // 1. .env* literal value scan
  if (repoDir && fs.existsSync(repoDir)) {
    const envFiles = findEnvFiles(repoDir);
    for (const envFile of envFiles) {
      const relEnv = path.relative(repoDir, envFile).replace(/\\/g, '/');
      const secrets = extractEnvSecrets(envFile);
      for (const { key, value } of secrets) {
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].includes(value)) {
            issues.push(
              `Secret leak (line ${i + 1}): value of ${key} from ${relEnv} appears in PR body (value redacted)`
            );
            break;
          }
        }
      }
    }
  }

  // 2. Common secret pattern scan
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;

    for (const { name, re } of SECRET_PATTERNS) {
      if (re.test(line)) {
        issues.push(`Secret pattern (line ${lineNo}): matched ${name}`);
      }
    }

    // Bearer <token>
    const bearerMatches = line.matchAll(/\bBearer\s+([^\s"'`,;]+)/g);
    for (const m of bearerMatches) {
      if (!isPlaceholderToken(m[1])) {
        issues.push(`Secret pattern (line ${lineNo}): unredacted Bearer token`);
      }
    }

    // Credentials in URL: scheme://user:pass@host
    const urlCredMatches = line.matchAll(/[a-z][a-z0-9+.-]*:\/\/([^/\s:@]+):([^/\s@]+)@[^\s"'`]+/gi);
    for (const m of urlCredMatches) {
      if (!isPlaceholderToken(m[2])) {
        issues.push(`Secret pattern (line ${lineNo}): credentials embedded in URL`);
      }
    }

    // Auth / cookie headers with literal values (ignore prose that doesn't have Header: value)
    const headerMatch = line.match(
      /(?:^|[\s"'`(-])(Authorization|X-Api-Key|Set-Cookie|Cookie)\s*:\s*([^\r\n"'`]+)/i
    );
    if (headerMatch) {
      const headerName = headerMatch[1];
      const val = headerMatch[2].trim();
      const firstToken = val.split(/\s+/)[0];
      const secondToken = val.split(/\s+/)[1] || '';
      const isBearerOrBasic = /^(?:Bearer|Basic|Token)$/i.test(firstToken);
      const effectiveToken = isBearerOrBasic ? secondToken : firstToken;
      if (effectiveToken && !isPlaceholderToken(effectiveToken)) {
        // Avoid double-reporting Bearer which was already caught above
        if (!(firstToken.toLowerCase() === 'bearer')) {
          issues.push(
            `Secret pattern (line ${lineNo}): unredacted ${headerName} header value`
          );
        }
      }
    }
  }

  return issues;
}

/**
 * Extract the content under a markdown heading (level 2 or 3) up to the next heading of same or higher level.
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
 * Parse ### Unresolved findings entries and check format, security privacy, and reasons.
 */
function parseAndCheckUnresolved(sectionText, options = {}) {
  const errors = [];
  const entries = [];
  let isNone = false;
  let isNotTriaged = false;

  if (sectionText === null) {
    errors.push('Missing `### Unresolved findings` section');
    return { entries, isNone, isNotTriaged, errors };
  }

  const lines = extractUnresolvedBlockLines(sectionText);

  if (lines.length === 0) {
    errors.push('`### Unresolved findings` section is empty (write "None" when no findings remain)');
    return { entries, isNone, isNotTriaged, errors };
  }

  if (lines.length === 1 && /^none\.?$/i.test(lines[0])) {
    isNone = true;
    if (options.triageFailed) {
      errors.push(
        'Triage failed: `### Unresolved findings` must be the single `- not triaged: triage failed twice (<n> raw findings, in the ship report)` line'
      );
    }
    return { entries, isNone, isNotTriaged, errors };
  }

  if (
    lines.length === 1 &&
    /^(?:-|\*)\s+not triaged:\s+triage failed twice\s*\(\d+\s+raw findings,\s+in the ship report\)\s*$/i.test(
      lines[0]
    )
  ) {
    isNotTriaged = true;
    return { entries, isNone, isNotTriaged, errors };
  }

  const bulletLines = [];
  for (const l of lines) {
    if (/^(?:-|\*)\s+/.test(l)) {
      bulletLines.push(l);
    } else {
      errors.push(
        `\`### Unresolved findings\` contains non-bullet line inside the findings list (separate free-form reviewer notes with a blank line): "${l}"`
      );
    }
  }
  if (bulletLines.length === 0) {
    errors.push(
      '`### Unresolved findings` must be "None", the `not triaged` line, or `- [SEVERITY] (sources) ...` bullets'
    );
    return { entries, isNone, isNotTriaged, errors };
  }

  for (const line of bulletLines) {
    if (/^(?:-|\*)\s+not triaged:/i.test(line)) {
      isNotTriaged = true;
      if (bulletLines.length > 1) {
        errors.push(
          'When triage failed, `### Unresolved findings` must contain only the single `not triaged` line and name no individual findings'
        );
      }
      continue;
    }

    const m = line.match(/^(?:-|\*)\s+\[(CRITICAL|HIGH|MEDIUM|LOW)\]\s+\(([^)\n]+)\)\s*(.*)$/);
    if (!m) {
      errors.push(
        `Invalid Unresolved findings entry format (expected "- [SEVERITY] (sources) ..."): "${line}"`
      );
      continue;
    }

    const severity = m[1];
    const sources = m[2]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const rest = m[3];

    if (sources.length === 0) {
      errors.push(`Unresolved finding has empty source list: "${line}"`);
    }
    for (const src of sources) {
      if (!Object.prototype.hasOwnProperty.call(SOURCE_TO_GATE, src)) {
        errors.push(
          `Unresolved finding names unknown source "${src}" (expected one of: ${Object.keys(SOURCE_TO_GATE).join(', ')}): "${line}"`
        );
      }
    }

    const isSecurity =
      sources.some((s) => SECURITY_SOURCES.has(s)) ||
      /\[security\]|security finding/i.test(rest);

    if (isSecurity) {
      if (!/security finding,\s*details shared privately/i.test(rest)) {
        errors.push(
          `Unresolved security finding must use neutral wording "security finding, details shared privately": "${line}"`
        );
      }
      // Must not expose file:line or path
      if (/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+:\d+/.test(rest)) {
        errors.push(
          `Unresolved security finding exposes file:line location in PR body (keep location private): "${line}"`
        );
      }
      // Must not include triage reason (which can name the class)
      if (ALLOWED_UNRESOLVED_REASON_RE.test(rest)) {
        errors.push(
          `Unresolved security finding includes an unfixed reason in PR body (keep reason in ship report only): "${line}"`
        );
      }
    } else {
      if (!ALLOWED_UNRESOLVED_REASON_RE.test(rest)) {
        errors.push(
          `Unresolved finding is missing a valid fix-loop reason: "${line}"`
        );
      }
    }

    entries.push({ severity, sources, rest, isSecurity, line });
  }

  if (options.triageFailed && !isNotTriaged) {
    errors.push(
      'Triage failed: `### Unresolved findings` must be the single `- not triaged: triage failed twice (<n> raw findings, in the ship report)` line'
    );
  }

  return { entries, isNone, isNotTriaged, errors };
}

/**
 * Get changed harness files from git diff <base>...HEAD.
 */
function getChangedHarnessFiles(repoDir, baseBranch) {
  if (!baseBranch) return [];
  const out = execFileSync(
    'git',
    ['diff', '--name-only', '-z', '--end-of-options', `${baseBranch}...HEAD`],
    { cwd: repoDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  );
  return out
    .split('\0')
    .filter(Boolean)
    .filter(isHarnessFile);
}

/**
 * Full PR description validation.
 */
function checkPrBody(markdown, options = {}) {
  const errors = [];
  const warnings = [];
  const repoDir = options.repoDir || process.cwd();

  // 1. Secret scan
  const secretIssues = scanForSecrets(markdown, repoDir);
  errors.push(...secretIssues);

  // 2. Zero .claude/dev/ trace
  const lines = markdown.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (/\.claude\/dev(?:\/|\b)/.test(lines[i])) {
      errors.push(
        `Dev-tasks leak (line ${i + 1}): PR description must carry zero trace of .claude/dev/`
      );
    }
  }

  // 3. Required H2 sections
  for (const heading of REQUIRED_SECTIONS) {
    const content = extractSection(markdown, 2, heading);
    if (content === null) {
      errors.push(`Missing required section: \`## ${heading}\``);
    } else if (content.length === 0) {
      errors.push(`Section \`## ${heading}\` is empty`);
    }
  }

  // 4. Risk Assessment table + Risk Level verification
  const riskParsed = parsePrBodyRisk(markdown);
  errors.push(...riskParsed.errors);

  const riskComputed = computeRiskLevel({
    gates: riskParsed.gates,
    reversibility: riskParsed.reversibility,
    unresolvedSeverities: riskParsed.unresolvedSeverities,
    failingTests: options.failingTests,
    skippedGates: options.skippedGates,
    seriousPerfRegression: options.seriousPerfRegression,
    outsideShipMode: options.outsideShipMode,
    existingCriticalSecurity: options.existingCriticalSecurity,
  });

  if (riskComputed.ok) {
    if (riskParsed.statedLevel && riskParsed.statedLevel !== riskComputed.level) {
      errors.push(
        `Risk Level mismatch: PR states "${riskParsed.statedLevel}", rubric computes "${riskComputed.level}"`
      );
    }
  } else {
    // Avoid duplicating reversibility error already emitted by parsePrBodyRisk
    for (const err of riskComputed.errors) {
      if (err.startsWith('Invalid reversibility') && riskParsed.reversibility === null) continue;
      errors.push(err);
    }
  }

  // 5. Simplify pre-pass line
  const simplifyMatch = markdown.match(/^\*\*Simplify pre-pass:\*\*\s*(.+)$/m);
  if (!simplifyMatch) {
    errors.push('Missing `**Simplify pre-pass:**` line under Risk Assessment');
  } else {
    const simplifyText = simplifyMatch[1].trim();
    if (!/^(?:Ran|Skipped|N\/A|Not run)\s*(?:—|--|-)/i.test(simplifyText)) {
      errors.push(
        `Invalid Simplify pre-pass format: "${simplifyText}" (expected "Ran — ...", "Skipped — ...", "N/A — ...", or "Not run — ...")`
      );
    }
  }

  // 6. Changes section: New behavior or explicit No [intended] behavior change
  const changesSection = extractSection(markdown, 2, 'Changes');
  if (changesSection !== null) {
    const hasNewBehavior =
      /\*\*New behavior:\*\*/i.test(changesSection) ||
      /No behavior change\.?/i.test(changesSection) ||
      /No intended behavior change/i.test(changesSection);
    if (!hasNewBehavior) {
      errors.push(
        '`## Changes` must lead with `**New behavior:**`, "No behavior change.", or "No intended behavior change"'
      );
    }
  }

  // 7. Screenshots / Output: no bare "N/A" without a reason
  const outputSection = extractSection(markdown, 2, 'Screenshots / Output');
  if (outputSection !== null) {
    if (/^N\/A\.?$/i.test(outputSection.trim())) {
      errors.push(
        '`## Screenshots / Output` cannot be bare "N/A" — write `N/A — <reason>` when nothing is runnable'
      );
    }
  }

  // 8. Needs human review line
  const nhrMatch = markdown.match(/^\*\*Needs human review:?\*\*:?\s*(.+)$/m);
  const nhrText = nhrMatch ? nhrMatch[1].trim() : null;
  if (!nhrText) {
    errors.push('Missing `**Needs human review:**` line under Notes for Reviewers');
  }

  // 9. Unresolved findings parsing & checks
  const unresSection = extractSection(markdown, 3, 'Unresolved findings');
  const unres = parseAndCheckUnresolved(unresSection, {
    triageFailed: options.triageFailed,
  });
  errors.push(...unres.errors);

  // 10. Risk table <-> Unresolved findings agreement (reviewing gates)
  if (!unres.isNotTriaged && riskComputed.ok) {
    const highestByGate = {};
    for (const entry of unres.entries) {
      for (const src of entry.sources) {
        const gate = SOURCE_TO_GATE[src];
        if (!gate) continue;
        const prev = highestByGate[gate];
        if (!prev || SEVERITY_RANK[entry.severity] > SEVERITY_RANK[prev]) {
          highestByGate[gate] = entry.severity;
        }
      }
    }

    for (const gate of REVIEWING_GATES) {
      const rowRaw = riskParsed.gates[gate] || '';
      const issuesMatch = rowRaw.trim().match(/^ISSUES\s*\((LOW|MEDIUM|HIGH|CRITICAL)\)$/);
      const expectedSev = highestByGate[gate] || null;

      if (issuesMatch && !expectedSev) {
        errors.push(
          `Risk table / Unresolved mismatch: "${gate}" reads "${rowRaw}" but no Unresolved findings entry names that gate`
        );
      } else if (issuesMatch && expectedSev && issuesMatch[1] !== expectedSev) {
        errors.push(
          `Risk table / Unresolved mismatch: "${gate}" reads "ISSUES (${issuesMatch[1]})" but highest Unresolved finding for it is ${expectedSev}`
        );
      } else if (!issuesMatch && expectedSev) {
        errors.push(
          `Risk table / Unresolved mismatch: Unresolved findings name "${gate}" (${expectedSev}) but its row reads "${rowRaw}" instead of "ISSUES (${expectedSev})"`
        );
      }
    }
  }

  // 11. Needs human review consistency
  const isNormalReview =
    nhrText !== null && /^nothing beyond a normal review\.?$/i.test(nhrText);
  const needsHumanReasons = [];

  if (riskComputed.ok) {
    for (const dim of DIMENSIONS) {
      const val = (riskParsed.gates[dim] || '').trim();
      if (/^(?:NOT RUN|N\/A)\b/.test(val)) {
        needsHumanReasons.push(`gate "${dim}" is ${val}`);
      } else if (dim === 'Tests' && /^ISSUES\b/.test(val)) {
        needsHumanReasons.push(`Tests gate is ${val}`);
      } else if (dim === 'Runtime verification' && /^ISSUES\b/.test(val)) {
        needsHumanReasons.push(`Runtime verification gate is ${val}`);
      } else if (/^ISSUES\s*\((MEDIUM|HIGH|CRITICAL)\)$/.test(val)) {
        needsHumanReasons.push(`gate "${dim}" is ${val}`);
      }
    }
  }
  if (options.failingTests) {
    needsHumanReasons.push('failing tests');
  }
  if (options.skippedGates) {
    needsHumanReasons.push('gates skipped in ship mode');
  }
  if (options.seriousPerfRegression) {
    needsHumanReasons.push('serious performance regression');
  }
  if (riskParsed.reversibility === 'one-way') {
    needsHumanReasons.push('change is a one-way door');
  }
  if (unres.entries.some((e) => SEVERITY_RANK[e.severity] >= SEVERITY_RANK.MEDIUM)) {
    needsHumanReasons.push('unresolved MEDIUM or higher finding');
  }
  if (unres.entries.some((e) => /awaiting author decision/i.test(e.rest))) {
    needsHumanReasons.push('finding awaiting author decision');
  }
  if (options.triageFailed || unres.isNotTriaged) {
    needsHumanReasons.push('triage failed twice');
  }
  if (options.existingCriticalSecurity) {
    needsHumanReasons.push('existing critical security issue');
  }

  // Changed harness files check (when --base is supplied)
  let changedHarnessFiles = [];
  if (options.baseBranch) {
    try {
      changedHarnessFiles = getChangedHarnessFiles(repoDir, options.baseBranch);
    } catch (err) {
      warnings.push(`Could not diff against base "${options.baseBranch}": ${err.message}`);
    }
    for (const hf of changedHarnessFiles) {
      needsHumanReasons.push(`changed harness file ${hf}`);
      if (nhrText && !nhrText.includes(hf) && !nhrText.includes(path.posix.basename(hf))) {
        errors.push(
          `Needs human review must name changed harness file "${hf}"`
        );
      }
    }
  }

  if (isNormalReview && needsHumanReasons.length > 0) {
    errors.push(
      `Needs human review says "nothing beyond a normal review", but human review is required because: ${needsHumanReasons.join('; ')}`
    );
  }

  return {
    ok: errors.length === 0,
    computedRiskLevel: riskComputed.level,
    statedRiskLevel: riskParsed.statedLevel,
    needsHumanReviewLabel: !isNormalReview,
    changedHarnessFiles,
    errors,
    warnings,
  };
}

function parseCliArgs(argv) {
  const opts = {
    bodyFile: null,
    repoDir: process.cwd(),
    baseBranch: null,
    failingTests: false,
    skippedGates: false,
    seriousPerfRegression: false,
    outsideShipMode: false,
    existingCriticalSecurity: false,
    triageFailed: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--body-file') {
      opts.bodyFile = argv[++i];
    } else if (arg === '--repo') {
      opts.repoDir = argv[++i];
    } else if (arg === '--base') {
      opts.baseBranch = argv[++i];
    } else if (arg === '--failing-tests') {
      opts.failingTests = true;
    } else if (arg === '--skipped-gates') {
      opts.skippedGates = true;
    } else if (arg === '--serious-perf-regression') {
      opts.seriousPerfRegression = true;
    } else if (arg === '--outside-ship-mode') {
      opts.outsideShipMode = true;
    } else if (arg === '--existing-critical-security') {
      opts.existingCriticalSecurity = true;
    } else if (arg === '--triage-failed') {
      opts.triageFailed = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function printHelp() {
  console.log(`Usage:
  node check-pr-body.js --body-file <path> [options]

Options:
  --body-file <path>             Path to the drafted PR description file (required)
  --repo <dir>                   Repo root to scan .env* files and git diff (default: cwd)
  --base <ref>                   Base branch for checking changed harness files on Needs human review
  --failing-tests                Failing tests present (CRITICAL floor)
  --skipped-gates                User chose to skip gates in ship mode (CRITICAL floor)
  --serious-perf-regression      Serious performance regression (CRITICAL floor)
  --outside-ship-mode            Standalone mode (any CRITICAL security finding -> CRITICAL)
  --existing-critical-security   Existing CRITICAL security finding present
  --triage-failed                Triage failed twice (requires single not-triaged line)
  --json                         Print JSON output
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

  if (opts.help || !opts.bodyFile) {
    printHelp();
    return opts.help ? 0 : 2;
  }

  if (!fs.existsSync(opts.bodyFile)) {
    console.error(`Error: file not found: ${opts.bodyFile}`);
    return 2;
  }

  const markdown = fs.readFileSync(opts.bodyFile, 'utf8');
  const res = checkPrBody(markdown, opts);

  if (opts.json) {
    console.log(JSON.stringify(res, null, 2));
  } else if (res.ok) {
    console.log(`OK: PR description passed all checks (Risk Level: ${res.computedRiskLevel})`);
    console.log(
      `needs-human-review label: ${res.needsHumanReviewLabel ? 'YES' : 'NO'}`
    );
    for (const w of res.warnings) {
      console.log(`Warning: ${w}`);
    }
  } else {
    console.log(`FAIL: PR description failed ${res.errors.length} check(s):`);
    for (const err of res.errors) {
      console.log(`- ${err}`);
    }
    for (const w of res.warnings) {
      console.log(`Warning: ${w}`);
    }
  }
  return res.ok ? 0 : 1;
}

if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}

module.exports = {
  isHarnessFile,
  findEnvFiles,
  extractEnvSecrets,
  scanForSecrets,
  extractSection,
  parseAndCheckUnresolved,
  checkPrBody,
  main,
};
