#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  DIMENSIONS,
  SEVERITY_RANK,
  RISK_FLAGS,
  extractSection,
  extractUnresolvedBlockLines,
  verifyPrBodyRisk,
} = require('./verify-risk-level');

const SECRET_KEY_RE = /(TOKEN|KEY|SECRET|PASS|AUTH|DSN)/i;

const SKIP_ENV_FILE_RE = /^\.env(?:\.[^.]+)*\.(?:example|sample|template|dist)$/i;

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
  '.venv',
  'venv',
  '.tox',
  'coverage',
  '.gradle',
  '.terraform',
  '.turbo',
  'Pods',
]);

const MIN_RAW_ENV_SECRET_LEN = 8;
const MIN_CONTEXT_ENV_SECRET_LEN = 3;

const PLACEHOLDER_VALUE_RE =
  /^(?:<[^>]+>|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|\*{3,}|\.{3,}|redacted|changeme|placeholder|example|dummy|none|null|true|false)$/i;

const COMMON_DEV_VALUE_RE =
  /^(?:test|testing|postgres|postgresql|password|secret|localhost|local|dev|development|admin|root|guest|12345678|123456789|1234567890)$/i;

const BEARER_PROSE_WORDS = new Set([
  'token',
  'tokens',
  'auth',
  'authentication',
  'authorization',
  'header',
  'headers',
  'scheme',
  'schemes',
  'flow',
  'support',
  'format',
  'prefix',
  'middleware',
  'check',
  'checks',
  'credential',
  'credentials',
  'access',
  'string',
  'value',
  'based',
]);

const SECRET_PATTERNS = [
  { name: 'Stripe secret key (sk_live_/sk_test_)', re: /sk_(?:live|test)_[A-Za-z0-9_-]{6,}/ },
  {
    name: 'OpenAI-style secret key (sk-)',
    re: /(?:^|[^a-zA-Z]|\\n|%[0-9a-fA-F]{2})sk-[A-Za-z0-9_-]{6,}/,
  },
  { name: 'GitHub token (ghp_/gho_/ghu_/ghs_/ghr_)', re: /gh[pousr]_[A-Za-z0-9]{10,}/ },
  { name: 'GitHub fine-grained PAT (github_pat_)', re: /github_pat_[A-Za-z0-9_]{10,}/ },
  { name: 'GitLab PAT (glpat-)', re: /glpat-[A-Za-z0-9_-]{8,}/ },
  { name: 'Slack token (xox*)', re: /xox[a-z]-[A-Za-z0-9-]{8,}/ },
  { name: 'Google API key (AIza)', re: /AIza[0-9A-Za-z_-]{20,}/ },
  { name: 'AWS access key (AKIA)', re: /AKIA[0-9A-Z]{16}/ },
  { name: 'JWT (eyJ...)', re: /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/ },
  {
    name: 'Private key block (-----BEGIN)',
    re: /-----BEGIN\s+(?:[A-Z0-9 ]+\s+)?PRIVATE KEY(?:\s+BLOCK)?-----/,
  },
];

const DEV_TASKS_LEAK_RE = /\.claude\/dev(?:\/|(?=$|[\s"'`),.:;!?\]}]))/;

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

  // Everything under .agents/, .claude/, .gemini/, .cursor/, .clinerules/ at any depth
  if (/(?:^|\/)\.(?:agents|claude|gemini|cursor|clinerules)\//.test(norm)) {
    return true;
  }

  // Common lint config files (at any depth)
  if (
    /^\.eslintrc(?:\..+)?$/.test(base) ||
    /^eslint\.config\.(?:js|cjs|mjs|ts|cts|mts)$/.test(base) ||
    /^tslint\.json$/.test(base) ||
    /^\.prettierrc(?:\..+)?$/.test(base) ||
    /^prettier\.config\.(?:js|cjs|mjs|ts)$/.test(base) ||
    /^biome\.jsonc?$/.test(base) ||
    /^ruff\.toml$/.test(base) ||
    /^\.ruff\.toml$/.test(base) ||
    /^\.flake8$/.test(base) ||
    /^\.pylintrc$/.test(base) ||
    /^\.rubocop\.ya?ml$/.test(base) ||
    /^\.golangci\.(?:ya?ml|toml)$/.test(base) ||
    /^\.?rustfmt\.toml$/.test(base) ||
    /^\.?clippy\.toml$/.test(base) ||
    /^\.swiftlint\.ya?ml$/.test(base) ||
    /^\.pre-commit-config\.ya?ml$/.test(base) ||
    /^\.clang-(?:tidy|format)$/.test(base) ||
    /^\.yamllint(?:\.[^.]+)?$/.test(base) ||
    /^\.hadolint\.ya?ml$/.test(base) ||
    /^detekt\.ya?ml$/.test(base) ||
    /^phpcs\.xml(?:\.dist)?$/.test(base) ||
    /^phpstan\.neon(?:\.dist)?$/.test(base) ||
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
          if (SKIP_ENV_FILE_RE.test(entry.name)) continue;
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

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Resolve repo root via `git rev-parse --show-toplevel`, validating explicit
 * `--repo` directories and optionally requiring a git work tree.
 */
function resolveRepoRoot(explicitRepoDir, { requireGit = false } = {}) {
  const startDir = explicitRepoDir ? path.resolve(explicitRepoDir) : process.cwd();
  if (explicitRepoDir) {
    if (!fs.existsSync(startDir) || !fs.statSync(startDir).isDirectory()) {
      throw new Error(`Repository directory not found: ${explicitRepoDir}`);
    }
  }
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: startDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    if (top) return top;
  } catch {
    if (requireGit) {
      throw new Error(`Not a git work tree: ${explicitRepoDir || startDir}`);
    }
  }
  return startDir;
}

/**
 * Parse secret-like key/value pairs from a .env file.
 * Values are kept in memory only and NEVER printed.
 *
 * Hybrid matching avoids false positives from short/common dev values (like
 * JWT_SECRET=test or DB_PASSWORD=postgres) in prose while still catching them
 * in secret-shaped contexts and catching non-common secrets everywhere.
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
    if (val.length < MIN_CONTEXT_ENV_SECRET_LEN) continue;
    if (PLACEHOLDER_VALUE_RE.test(val)) continue;
    const isCommonDev = COMMON_DEV_VALUE_RE.test(val);
    const hasMixedAlnum = val.length >= 6 && /[0-9]/.test(val) && /[a-zA-Z]/.test(val);
    const matchMode =
      !isCommonDev && (val.length >= MIN_RAW_ENV_SECRET_LEN || hasMixedAlnum)
        ? 'raw'
        : 'context';
    secrets.push({ key, value: val, matchMode });
  }
  return secrets;
}

/**
 * Check whether a short/common .env secret value appears in a secret-shaped
 * context on a line (key/value assignment, JSON field, URL credentials, or
 * auth/bearer header) rather than incidental prose.
 */
function matchesSecretContext(line, key, value) {
  const escVal = escapeRegex(value);
  const escKey = escapeRegex(key);
  const boundary = '(?=$|[\\s"\'`,;})\\]])';

  const assignRe = new RegExp(
    `(?:\\b${escKey}\\b|["']?[A-Za-z0-9_.-]*(?:token|key|secret|pass|passwd|password|auth|dsn|pwd)[A-Za-z0-9_.-]*["']?)\\s*[:=]\\s*["']?${escVal}${boundary}`,
    'i'
  );
  if (assignRe.test(line)) return true;

  const urlRe = new RegExp(`:\\/\\/[^/\\s:@]*:${escVal}@`, 'i');
  if (urlRe.test(line)) return true;

  const authRe = new RegExp(
    `(?:\\b(?:Bearer|Basic|Token)\\s+|["']?(?:Authorization|X-Api-Key|Set-Cookie|Cookie)["']?\\s*:\\s*["']?(?:(?:Bearer|Basic|Token)\\s+)?)${escVal}${boundary}`,
    'i'
  );
  if (authRe.test(line)) return true;

  return false;
}

function isPlaceholderToken(token) {
  const t = token.trim().replace(/^["'`]|["'`,;.)]+$/g, '');
  if (!t) return true;
  if (PLACEHOLDER_VALUE_RE.test(t)) return true;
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
      for (const { key, value, matchMode } of secrets) {
        for (let i = 0; i < lines.length; i++) {
          const hit =
            matchMode === 'raw'
              ? lines[i].includes(value)
              : matchesSecretContext(lines[i], key, value);
          if (hit) {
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

    // Bearer <token> (case-insensitive; ignore ordinary prose like "Bearer token support")
    const bearerMatches = line.matchAll(/\bBearer\s+([^\s"'`,;]+)/gi);
    let bearerHitOnLine = false;
    for (const m of bearerMatches) {
      const cleaned = m[1].trim().replace(/^["'`]|["'`,;.)]+$/g, '');
      if (BEARER_PROSE_WORDS.has(cleaned.toLowerCase())) continue;
      if (!isPlaceholderToken(m[1])) {
        issues.push(`Secret pattern (line ${lineNo}): unredacted Bearer token`);
        bearerHitOnLine = true;
      }
    }

    // Credentials in URL: scheme://user:pass@host or scheme://:pass@host
    const urlCredMatches = line.matchAll(/[a-z][a-z0-9+.-]*:\/\/([^/\s:@]*):([^/\s@]+)@[^\s"'`]+/gi);
    for (const m of urlCredMatches) {
      if (!isPlaceholderToken(m[2])) {
        issues.push(`Secret pattern (line ${lineNo}): credentials embedded in URL`);
      }
    }

    // Auth / cookie headers (plain HTTP headers or JSON-shaped `"Authorization": "..."`)
    const headerMatches = line.matchAll(
      /(?:^|[\s"'`({,-])["']?(Authorization|X-Api-Key|Set-Cookie|Cookie)["']?\s*:\s*["']?([^\r\n"'`},]+)/gi
    );
    for (const headerMatch of headerMatches) {
      const headerName = headerMatch[1];
      const lowerHeader = headerName.toLowerCase();
      const val = headerMatch[2].trim();

      if (lowerHeader === 'set-cookie' || lowerHeader === 'cookie') {
        const segments = val.split(';').map((s) => s.trim()).filter(Boolean);
        // Set-Cookie defines one cookie in segment 0 followed by attributes;
        // Cookie carries one or more `name=value` pairs.
        const pairsToCheck = lowerHeader === 'set-cookie' ? segments.slice(0, 1) : segments;
        for (const seg of pairsToCheck) {
          const eqIdx = seg.indexOf('=');
          const cookieVal = eqIdx === -1 ? seg : seg.slice(eqIdx + 1).trim();
          if (cookieVal && !isPlaceholderToken(cookieVal)) {
            issues.push(
              `Secret pattern (line ${lineNo}): unredacted ${headerName} header value`
            );
            break;
          }
        }
        continue;
      }

      const parts = val.split(/\s+/);
      const firstToken = parts[0] || '';
      const secondToken = parts[1] || '';
      const isBearerOrBasic = /^(?:Bearer|Basic|Token)$/i.test(firstToken);
      const effectiveToken = isBearerOrBasic ? secondToken : firstToken;
      if (effectiveToken && !isPlaceholderToken(effectiveToken)) {
        // Avoid double-reporting Bearer when already caught above
        if (!(firstToken.toLowerCase() === 'bearer' && bearerHitOnLine)) {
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
  for (let idx = 0; idx < lines.length; idx++) {
    const l = lines[idx];
    if (/^(?:-|\*)\s+/.test(l)) {
      bulletLines.push(l);
    } else {
      errors.push(
        `\`### Unresolved findings\` entry #${idx + 1} is not a bullet line (separate free-form reviewer notes with a blank line)`
      );
    }
  }
  if (bulletLines.length === 0) {
    errors.push(
      '`### Unresolved findings` must be "None", the `not triaged` line, or `- [SEVERITY] (sources) ...` bullets'
    );
    return { entries, isNone, isNotTriaged, errors };
  }

  for (let idx = 0; idx < bulletLines.length; idx++) {
    const line = bulletLines[idx];
    const entryLabel = `Unresolved findings entry #${idx + 1}`;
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
        `Invalid ${entryLabel} format (expected "- [SEVERITY] (sources) ...")`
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
      errors.push(`${entryLabel} has empty source list`);
    }
    for (const src of sources) {
      if (!Object.prototype.hasOwnProperty.call(SOURCE_TO_GATE, src)) {
        errors.push(
          `${entryLabel} names unknown source "${src}" (expected one of: ${Object.keys(SOURCE_TO_GATE).join(', ')})`
        );
      }
    }

    const isSecurity =
      sources.some((s) => SECURITY_SOURCES.has(s)) ||
      /\[security\]|security finding/i.test(rest);

    if (isSecurity) {
      if (
        !/^(?:(?:—|--|-)\s*)?security finding,\s*details shared privately\.?$/i.test(
          rest.trim()
        )
      ) {
        errors.push(
          `${entryLabel} (security) must use only the neutral wording "security finding, details shared privately" after sources`
        );
      }
      // Must not expose file:line or path
      if (/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+:\d+/.test(rest)) {
        errors.push(
          `${entryLabel} (security) exposes file:line location in PR body (keep location private)`
        );
      }
      // Must not include triage reason (which can name the class)
      if (ALLOWED_UNRESOLVED_REASON_RE.test(rest)) {
        errors.push(
          `${entryLabel} (security) includes an unfixed reason in PR body (keep reason in ship report only)`
        );
      }
    } else if (!options.outsideShipMode) {
      if (!ALLOWED_UNRESOLVED_REASON_RE.test(rest)) {
        errors.push(
          `${entryLabel} is missing a valid fix-loop reason`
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
 * Extract the full `**Needs human review:**` paragraph without eating newlines
 * into the next heading, and joining multi-line continuation lines.
 */
function extractNeedsHumanReview(markdown) {
  const lines = markdown.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\*\*Needs human review:?\*\*:?[ \t]*(.*)$/);
    if (!m) continue;
    const parts = [];
    const first = m[1].trim();
    if (first) parts.push(first);
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j].trim();
      if (!next) break;
      if (/^#{1,6}\s+/.test(next)) break;
      if (/^\*\*[^*]+:\*\*/.test(next)) break;
      parts.push(next);
    }
    const joined = parts.join(' ').trim();
    return joined || null;
  }
  return null;
}

/**
 * Get changed harness files from git diff <base>...<head>.
 */
function getChangedHarnessFiles(repoDir, baseBranch, headRef = 'HEAD') {
  if (!baseBranch) return [];
  const targetHead = headRef || 'HEAD';
  const out = execFileSync(
    'git',
    [
      'diff',
      '--name-only',
      '--no-renames',
      '-z',
      '--end-of-options',
      `${baseBranch}...${targetHead}`,
    ],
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
  let repoDir = options.repoDir;
  if (repoDir === undefined) {
    repoDir = resolveRepoRoot(null, { requireGit: false });
  } else if (repoDir !== null) {
    if (!fs.existsSync(repoDir) || !fs.statSync(repoDir).isDirectory()) {
      errors.push(`Repository directory not found: ${repoDir}`);
      repoDir = null;
    }
  }

  // 1. Secret scan
  const secretIssues = scanForSecrets(markdown, repoDir);
  errors.push(...secretIssues);

  // 2. Zero .claude/dev/ trace
  const lines = markdown.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (DEV_TASKS_LEAK_RE.test(lines[i])) {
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
  const riskFlags = {};
  for (const key of Object.values(RISK_FLAGS)) riskFlags[key] = Boolean(options[key]);
  const risk = verifyPrBodyRisk(markdown, riskFlags);
  const riskParsed = risk.parsed;
  const riskComputed = risk.computed;
  errors.push(...risk.errors);

  // 5. Simplify pre-pass line
  const simplifyMatch = markdown.match(/^\*\*Simplify pre-pass:\*\*\s*(.+)$/m);
  if (!simplifyMatch) {
    errors.push('Missing `**Simplify pre-pass:**` line under Risk Assessment');
  } else {
    const simplifyText = simplifyMatch[1].trim();
    if (!/^(?:Ran|Skipped|N\/A|Not run)\s*(?:—|--|-)/i.test(simplifyText)) {
      errors.push(
        'Invalid Simplify pre-pass format (expected "Ran — ...", "Skipped — ...", "N/A — ...", or "Not run — ...")'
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

  // 8. Needs human review paragraph
  const nhrText = extractNeedsHumanReview(markdown);
  if (!nhrText) {
    errors.push('Missing `**Needs human review:**` line under Notes for Reviewers');
  }

  // 9. Unresolved findings parsing & checks
  const unresSection = extractSection(markdown, 3, 'Unresolved findings');
  const unres = parseAndCheckUnresolved(unresSection, {
    triageFailed: options.triageFailed,
    outsideShipMode: options.outsideShipMode,
  });
  errors.push(...unres.errors);

  // 10. Risk table <-> Unresolved findings agreement (reviewing gates; ship mode only)
  if (!options.outsideShipMode && !unres.isNotTriaged && riskComputed.ok) {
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
    if (!repoDir) {
      errors.push(
        `Could not diff against base "${options.baseBranch}": repository directory is unavailable`
      );
    } else {
      try {
        changedHarnessFiles = getChangedHarnessFiles(
          repoDir,
          options.baseBranch,
          options.headRef
        );
      } catch (err) {
        errors.push(`Could not diff against base "${options.baseBranch}": ${err.message}`);
      }
    }
    for (const hf of changedHarnessFiles) {
      needsHumanReasons.push(`changed harness file ${hf}`);
      if (nhrText && !nhrText.includes(hf)) {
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
    repoDir: null,
    baseBranch: null,
    headRef: 'HEAD',
    triageFailed: false,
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
    } else if (arg === '--repo') {
      opts.repoDir = argv[++i];
    } else if (arg === '--base') {
      opts.baseBranch = argv[++i];
    } else if (arg === '--head') {
      opts.headRef = argv[++i];
    } else if (Object.prototype.hasOwnProperty.call(RISK_FLAGS, arg)) {
      opts[RISK_FLAGS[arg]] = true;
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
  --repo <dir>                   Repo root to scan .env* files and git diff (default: git top-level)
  --base <ref>                   Base branch for checking changed harness files on Needs human review
  --head <ref>                   Head ref for the diff range <base>...<head> (default: HEAD)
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

  try {
    opts.repoDir = resolveRepoRoot(opts.repoDir, {
      requireGit: Boolean(opts.baseBranch),
    });
  } catch (err) {
    console.error(`Error: ${err.message}`);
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
  SOURCE_TO_GATE,
  REVIEWING_GATES,
  SECURITY_SOURCES,
  isHarnessFile,
  resolveRepoRoot,
  findEnvFiles,
  extractEnvSecrets,
  matchesSecretContext,
  scanForSecrets,
  extractSection,
  extractNeedsHumanReview,
  parseAndCheckUnresolved,
  checkPrBody,
  main,
};
