'use strict';

/**
 * Finds secrets in text that is about to be public: known token shapes, auth
 * headers, credentials in URLs, and the values in a checkout's .env files.
 * It never prints a value.
 */

const fs = require('node:fs');
const path = require('node:path');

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

// Left boundary for prefixed secrets: not preceded by an alphanumeric char,
// except a written-out escape (`\n`, `\t`, `\x09`, `\u0009`) or a `%XX`
// URL-encoded delimiter (e.g. `token%3Dghp_...`).
const SECRET_PREFIX_BOUNDARY = '(?:(?<![A-Za-z0-9])|(?<=\\\\(?:[bfnrtv0]|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}))|(?<=%[0-9a-fA-F]{2}))';

const SECRET_PATTERNS = [
  {
    name: 'Stripe secret key (sk_live_/sk_test_)',
    re: new RegExp(`${SECRET_PREFIX_BOUNDARY}sk_(?:live|test)_[A-Za-z0-9_-]{6,}`),
  },
  {
    name: 'OpenAI-style secret key (sk-)',
    re: new RegExp(`${SECRET_PREFIX_BOUNDARY}sk-[A-Za-z0-9_-]{6,}`),
  },
  {
    name: 'GitHub token (ghp_/gho_/ghu_/ghs_/ghr_)',
    re: new RegExp(`${SECRET_PREFIX_BOUNDARY}gh[pousr]_[A-Za-z0-9]{10,}`),
  },
  {
    name: 'GitHub fine-grained PAT (github_pat_)',
    re: new RegExp(`${SECRET_PREFIX_BOUNDARY}github_pat_[A-Za-z0-9_]{10,}`),
  },
  {
    name: 'GitLab PAT (glpat-)',
    re: new RegExp(`${SECRET_PREFIX_BOUNDARY}glpat-[A-Za-z0-9_-]{8,}`),
  },
  {
    name: 'Slack token (xox*)',
    re: new RegExp(`${SECRET_PREFIX_BOUNDARY}xox[a-z]-[A-Za-z0-9-]{8,}`),
  },
  {
    name: 'Google API key (AIza)',
    re: new RegExp(`${SECRET_PREFIX_BOUNDARY}AIza[0-9A-Za-z_-]{20,}`),
  },
  {
    name: 'AWS access key (AKIA)',
    re: new RegExp(`${SECRET_PREFIX_BOUNDARY}AKIA[0-9A-Z]{16}`),
  },
  {
    name: 'JWT (eyJ...)',
    re: new RegExp(
      `${SECRET_PREFIX_BOUNDARY}eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}(?:\\.[A-Za-z0-9_-]*)?`
    ),
  },
  {
    name: 'Private key block (-----BEGIN)',
    re: /-----BEGIN\s+(?:[A-Z0-9 ]+\s+)?PRIVATE KEY(?:\s+BLOCK)?-----/,
  },
];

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

const MAX_CONTEXT_SCAN_LINE_LEN = 65536;
const CONTEXT_WINDOW_BEFORE = 160;
const CONTEXT_WINDOW_AFTER = 16;
const MAX_CONTEXT_WINDOWS = 128;

/**
 * Check whether a short/common .env secret value appears in a secret-shaped
 * context on a line (key/value assignment, JSON field, URL credentials, or
 * auth/bearer header) rather than incidental prose.
 */
function matchesSecretContext(line, key, value) {
  const lowerVal = value.toLowerCase();
  const capped =
    line.length > MAX_CONTEXT_SCAN_LINE_LEN
      ? line.slice(0, MAX_CONTEXT_SCAN_LINE_LEN)
      : line;
  const lowerLine = capped.toLowerCase();
  let pos = lowerLine.indexOf(lowerVal);
  if (pos === -1) return false;

  const escVal = escapeRegex(value);
  const escKey = escapeRegex(key);
  const boundary = '(?=$|[\\s"\'`,;})\\]])';

  const assignRe = new RegExp(
    `(?:(?<![A-Za-z0-9_.-])${escKey}\\b|(?<![A-Za-z0-9_.-])["']?[A-Za-z0-9_.-]{0,64}(?:token|key|secret|pass|passwd|password|auth|dsn|pwd)[A-Za-z0-9_.-]{0,64}["']?)\\s{0,8}[:=]\\s{0,8}["']?${escVal}${boundary}`,
    'i'
  );
  const urlRe = new RegExp(`:\\/\\/[^/\\s:@]{0,128}:${escVal}@`, 'i');
  const authRe = new RegExp(
    `(?:\\b(?:Bearer|Basic|Token)\\s{1,8}|["']?(?:Authorization|X-Api-Key|Set-Cookie|Cookie)["']?\\s{0,8}:\\s{0,8}["']?(?:(?:Bearer|Basic|Token)\\s{1,8})?)${escVal}${boundary}`,
    'i'
  );

  let checked = 0;
  while (pos !== -1 && checked < MAX_CONTEXT_WINDOWS) {
    const start = Math.max(0, pos - CONTEXT_WINDOW_BEFORE);
    const end = Math.min(capped.length, pos + value.length + CONTEXT_WINDOW_AFTER);
    const slice = capped.slice(start, end);
    if (assignRe.test(slice) || urlRe.test(slice) || authRe.test(slice)) {
      return true;
    }
    checked++;
    pos = lowerLine.indexOf(lowerVal, pos + Math.max(1, lowerVal.length));
  }

  return false;
}

function isPlaceholderToken(token) {
  const t = token.trim().replace(/^["'`]|["'`,;.)]+$/g, '');
  if (!t) return true;
  if (PLACEHOLDER_VALUE_RE.test(t)) return true;
  if (/^(?:your[_-]|my[_-]|fake[_-]|dummy[_-]|sample[_-]|example[_-])/i.test(t)) return true;
  return false;
}

function isTokenShaped(token) {
  const cleaned = token.trim().replace(/^["'`]|["'`,;.)]+$/g, '');
  if (!cleaned || isPlaceholderToken(cleaned)) return false;
  if (BEARER_PROSE_WORDS.has(cleaned.toLowerCase())) return false;
  if (cleaned.length < 8) return false;
  const hasLetter = /[A-Za-z]/.test(cleaned);
  const hasDigit = /[0-9]/.test(cleaned);
  if (hasLetter && hasDigit) return true;
  if (/[._/+=-]/.test(cleaned)) return true;
  if (cleaned.length >= 10 && /[a-z][A-Z]/.test(cleaned)) return true;
  return false;
}

function extractHeaderCandidates(line) {
  const results = [];
  const seen = new Set();
  const add = (headerName, rawVal) => {
    const key = `${headerName.toLowerCase()}:${rawVal}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ headerName, val: rawVal.trim() });
  };

  // 1. Line-start HTTP header (optional trace prefix `>`, `<`, `$`, or backtick)
  const startMatch = line.match(
    /^\s*(?:[><$]\s*)?`?(Authorization|X-Api-Key|Set-Cookie|Cookie)\s*:\s*([^\r\n`]+)/i
  );
  if (startMatch) {
    add(startMatch[1], startMatch[2]);
  }

  // 2. curl -H / --header flag
  for (const m of line.matchAll(
    /(?:-H|--header)\s+["'](Authorization|X-Api-Key|Set-Cookie|Cookie)\s*:\s*([^"'\r\n]+)["']/gi
  )) {
    add(m[1], m[2]);
  }

  // 3. JSON-shaped `"Authorization": "..."`
  for (const m of line.matchAll(
    /["'](Authorization|X-Api-Key|Set-Cookie|Cookie)["']\s*:\s*["']([^"'\r\n]+)["']/gi
  )) {
    add(m[1], m[2]);
  }

  // 4. Inline backticked cookie header (`Set-Cookie: name=val`)
  for (const m of line.matchAll(/`(Set-Cookie|Cookie)\s*:\s*([^`\r\n]+)`/gi)) {
    add(m[1], m[2]);
  }

  return results;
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

    // Bearer <token> (case-insensitive; require a token-shaped value to ignore prose like "Bearer JWTs")
    const bearerMatches = line.matchAll(/\bBearer\s+([^\s"'`,;]+)/gi);
    let bearerHitOnLine = false;
    for (const m of bearerMatches) {
      if (isTokenShaped(m[1])) {
        issues.push(`Secret pattern (line ${lineNo}): unredacted Bearer token`);
        bearerHitOnLine = true;
      }
    }

    // Credentials in URL: scheme://user:pass@host or scheme://:pass@host
    if (line.includes('://') && line.includes('@')) {
      const urlCredMatches = line.matchAll(
        /(?<![a-z0-9+.-])[a-z][a-z0-9+.-]{0,31}:\/\/([^/\s:@]{0,128}):([^/\s@]{1,256})@[^\s"'`]+/gi
      );
      for (const m of urlCredMatches) {
        if (!isPlaceholderToken(m[2])) {
          issues.push(`Secret pattern (line ${lineNo}): credentials embedded in URL`);
        }
      }
    }

    // Auth / cookie headers (HTTP header lines, curl -H, or JSON-shaped `"Authorization": "..."`)
    for (const { headerName, val } of extractHeaderCandidates(line)) {
      const lowerHeader = headerName.toLowerCase();

      if (lowerHeader === 'set-cookie' || lowerHeader === 'cookie') {
        const segments = val.split(';').map((s) => s.trim()).filter(Boolean);
        // Set-Cookie defines one cookie in segment 0 followed by attributes;
        // Cookie carries one or more `name=value` pairs.
        const pairsToCheck = lowerHeader === 'set-cookie' ? segments.slice(0, 1) : segments;
        for (const seg of pairsToCheck) {
          const kvMatch = seg.match(/^[A-Za-z0-9!#$%&'*+.^_`|~-]+=([^\s;]+)/);
          if (!kvMatch) continue;
          const cookieVal = kvMatch[1].trim();
          if (cookieVal && !isPlaceholderToken(cookieVal)) {
            issues.push(
              `Secret pattern (line ${lineNo}): unredacted ${headerName} header value`
            );
            break;
          }
        }
        continue;
      }

      const parts = val.split(/\s+/).filter(Boolean);
      const firstToken = parts[0] || '';
      const secondToken = parts[1] || '';
      const isAuthScheme = /^(?:Bearer|Basic|Token|ApiKey|Digest)$/i.test(firstToken);
      const effectiveToken = isAuthScheme ? secondToken : parts.length === 1 ? firstToken : '';
      if (effectiveToken && isTokenShaped(effectiveToken)) {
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

module.exports = { scanForSecrets };
