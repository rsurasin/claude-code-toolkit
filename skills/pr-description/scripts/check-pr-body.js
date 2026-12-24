#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { loadReport, locationText } = require('./review-report');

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
// except literal `\n` or `%XX` URL-encoded delimiters (e.g. `token%3Dghp_...`).
const SECRET_PREFIX_BOUNDARY = '(?:(?<![A-Za-z0-9])|(?<=\\\\n)|(?<=%[0-9a-fA-F]{2}))';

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

const DEV_TASKS_LEAK_RE = /\.claude\/dev(?:\/|(?=$|[\s"'`),.:;!?\]}]))/;


// Non-code extensions/basenames matching ship-context.js (checked by sync test)
const NON_CODE_EXTS = new Set([
  '.md',
  '.mdx',
  '.txt',
  '.rst',
  '.adoc',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.svg',
  '.webp',
  '.ico',
  '.pdf',
  '.mp4',
  '.mov',
  '.webm',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.otf',
]);

const NON_CODE_BASENAMES = new Set([
  'LICENSE',
  'LICENSE.txt',
  'LICENSE.md',
  'NOTICE',
  'AUTHORS',
  'CHANGELOG',
  'CODEOWNERS',
]);

// Non-code files excluded from docs-only gate scoping: MDX carries JSX and
// imports, SVG can carry script, and CODEOWNERS decides who must approve a
// change.
const DOCS_ONLY_EXCLUDED_EXTS = new Set(['.mdx', '.svg']);
const DOCS_ONLY_EXCLUDED_BASENAMES = new Set(['CODEOWNERS']);

// Agent instruction file names, in lower case (isHarnessFile compares in
// lower case). AGENT.md is read by Amp and Zed, CONVENTIONS.md by Aider.
const HARNESS_BASENAMES = new Set([
  'agents.md',
  'agents.override.md',
  'agent.md',
  'claude.md',
  'claude.local.md',
  'gemini.md',
  'warp.md',
  'crush.md',
  'qwen.md',
  'conventions.md',
  'review.md',
  '.cursorrules',
  '.windsurfrules',
  '.clinerules',
]);

// A symlink (120000) or gitlink (160000) is never docs-only, whatever its
// name: its target is outside the reviewed text.
const NON_DOCS_MODES = new Set(['120000', '160000']);

/**
 * Determine whether a repo-relative file path is a harness file per
 * pr-description / commit-push-pr.
 */
function isHarnessFile(relPath) {
  // Compared in lower case: a case-insensitive filesystem (macOS, Windows,
  // WSL under /mnt) loads claude.md or AGENTS.MD as the instruction file.
  const norm = relPath.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  const base = path.posix.basename(norm);

  // Agent instruction files at any depth
  if (HARNESS_BASENAMES.has(base)) {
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
    /^\.eslintignore$/.test(base) ||
    /^tslint\.json$/.test(base) ||
    /^\.jshint(?:rc|ignore)$/.test(base) ||
    /^\.oxlintrc\.json$/.test(base) ||
    /^\.prettierrc(?:\..+)?$/.test(base) ||
    /^prettier\.config\.(?:js|cjs|mjs|ts|cts|mts)$/.test(base) ||
    /^\.prettierignore$/.test(base) ||
    /^biome\.jsonc?$/.test(base) ||
    /^ruff\.toml$/.test(base) ||
    /^\.ruff\.toml$/.test(base) ||
    /^\.flake8$/.test(base) ||
    /^\.pylintrc$/.test(base) ||
    /^\.rubocop(?:_todo)?\.ya?ml$/.test(base) ||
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
    /^\.markdownlint(?:-cli2)?(?:\..+)?$/.test(base) ||
    /^\.markdownlintignore$/.test(base) ||
    /^\.stylelintrc(?:\..+)?$/.test(base) ||
    /^stylelint\.config\.(?:js|cjs|mjs|ts|cts|mts)$/.test(base) ||
    /^\.stylelintignore$/.test(base) ||
    /^\.editorconfig$/.test(base)
  ) {
    return true;
  }

  return false;
}

// Fails closed: a file that may instruct an agent or configure a tool is
// never docs-only, even when no harness yet reads that path.
function isAgentOrSkillPrompt(relPath) {
  const norm = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  const base = path.posix.basename(norm);
  const dirs = norm.split('/').slice(0, -1);

  // Skill definitions at any depth, in any case
  if (base.toLowerCase() === 'skill.md') {
    return true;
  }

  // Prompt, chat mode, instructions, and agent files by suffix, and any
  // markdown or text file with "prompt" in its name (system-prompt.md,
  // system_prompt.txt)
  if (
    /\.(?:prompt|chatmode|instructions|agent)\.mdx?$/i.test(base) ||
    /prompt[^/]*\.(?:mdx?|txt)$/i.test(base)
  ) {
    return true;
  }

  // A .txt file under a source folder at any depth is likely loaded at
  // runtime (a prompt or template), so it is reviewed as code
  if (
    /\.txt$/i.test(base) &&
    dirs.some((dir) => /^(?:src|lib|app)$/i.test(dir))
  ) {
    return true;
  }

  // Anything under a dot-directory at any depth (.claude-plugin/, .github/,
  // .windsurf/, .kiro/, .roo/, .continue/, .junie/, ...)
  if (dirs.some((dir) => dir.startsWith('.'))) {
    return true;
  }

  // Agent, skill, command, prompt, eval, and output style dirs at any depth,
  // singular or plural, except under a top-level docs/ dir
  if (
    dirs[0] !== 'docs' &&
    dirs.some((dir) =>
      /^(?:agents?|skills?|commands?|prompts?|evals?|output-styles)$/i.test(dir)
    )
  ) {
    return true;
  }

  return false;
}

function isNonCodeFile(relPath) {
  const norm = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  const base = path.posix.basename(norm);
  // Build/CI/dependency manifests are code even if yaml/json/txt
  if (norm.startsWith('.github/workflows/')) return false;
  if (
    base.toLowerCase() === 'cmakelists.txt' ||
    /(?:requirements|constraints)[^/]*\.txt$/i.test(base) ||
    /(?:^|\/)requirements\/(?:.+\/)?[^/]+\.txt$/i.test(norm) ||
    /^(?:runtime|packages|apt|bindep)\.txt$/i.test(base)
  ) {
    return false;
  }
  if (
    NON_CODE_BASENAMES.has(base) ||
    /^LICENSE(?:-[A-Za-z0-9_-]+(?:\.\d+)*)?(?:\.(?:txt|md|rst|adoc))?$/i.test(base)
  ) {
    return true;
  }
  const ext = path.posix.extname(base).toLowerCase();
  return NON_CODE_EXTS.has(ext);
}

function isDocsOnlyFile(relPath) {
  const base = path.posix.basename(relPath.replace(/\\/g, '/'));
  const ext = path.posix.extname(base).toLowerCase();
  return (
    isNonCodeFile(relPath) &&
    !DOCS_ONLY_EXCLUDED_EXTS.has(ext) &&
    !DOCS_ONLY_EXCLUDED_BASENAMES.has(base) &&
    !isHarnessFile(relPath) &&
    !isAgentOrSkillPrompt(relPath)
  );
}

/**
 * Parse `git diff --raw --no-renames -z` output into { path, srcMode, dstMode }.
 */
function parseRawDiff(out) {
  const fields = String(out).split('\0');
  const entries = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const meta = fields[i];
    if (!meta.startsWith(':')) break;
    const [srcMode, dstMode] = meta.slice(1).split(' ');
    entries.push({ path: fields[i + 1], srcMode, dstMode });
  }
  return entries;
}

function isDocsOnlyEntry(entry) {
  return (
    !NON_DOCS_MODES.has(entry.srcMode) &&
    !NON_DOCS_MODES.has(entry.dstMode) &&
    isDocsOnlyFile(entry.path)
  );
}

// Site generators that run .md as code: Docusaurus v3 compiles it as MDX
// (JSX and imports) by default, and VitePress and VuePress compile it into
// Vue components (<script setup>, components, template expressions). In a
// repo with one of their configs, at any depth, no .md file is docs-only.
// Matched against the full path, since the VitePress and VuePress configs
// are named by their folder.
const MD_AS_CODE_CONFIG_RE =
  /(?:^|\/)(?:(?:docusaurus\.config|\.vitepress\/config(?:\/index)?|\.vuepress\/config)\.(?:js|cjs|mjs|ts|cts|mts)|\.vuepress\/config\.(?:ya?ml|toml))$/i;

/**
 * List the configs at <ref> that make .md compile as code (MDX or Vue).
 */
function findMdAsCodeConfigs(repoDir, ref) {
  const out = execFileSync(
    'git',
    ['ls-tree', '-r', '--name-only', '-z', '--end-of-options', ref],
    {
      cwd: repoDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 256 * 1024 * 1024,
    }
  );
  return out
    .split('\0')
    .filter((p) => p && MD_AS_CODE_CONFIG_RE.test(p));
}

function isDocsOnlyDiff(entries, mdAsCode) {
  return (
    entries.length > 0 &&
    entries.every((e) => isDocsOnlyEntry(e) && !(mdAsCode && /\.md$/i.test(e.path)))
  );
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

/** A regex for `loc` as a whole token, with or without a leading `./`. */
function locationRegex(loc, flags = '') {
  return new RegExp(`(?<![A-Za-z0-9_./-])(?:\\./)?${escapeRegex(loc)}(?![0-9A-Za-z_/-]|\\.[0-9A-Za-z_])`, flags);
}

/**
 * Whether `text` names `loc` (a path or `path:LINE`) as a whole token,
 * with or without a leading `./`.
 */
function mentionsLocation(text, loc) {
  return locationRegex(loc).test(text);
}

/** `text` with each mention of `loc` (same boundaries as mentionsLocation) replaced by `placeholder`. */
function redactLocation(text, loc, placeholder) {
  return String(text).replace(locationRegex(loc, 'g'), placeholder);
}

/**
 * Get changed files with their modes ({ path, srcMode, dstMode }) from git
 * diff <base>...<head>.
 */
function getChangedEntries(repoDir, baseBranch, headRef = 'HEAD') {
  if (!baseBranch) return [];
  const targetHead = headRef || 'HEAD';
  const out = execFileSync(
    'git',
    [
      'diff',
      '--raw',
      '--no-renames',
      '-z',
      '--end-of-options',
      `${baseBranch}...${targetHead}`,
    ],
    {
      cwd: repoDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      // The default 1 MiB overflows (ENOBUFS) at about 14k changed files
      maxBuffer: 256 * 1024 * 1024,
    }
  );
  return parseRawDiff(out);
}


/**
 * The checks on a PR body: no secret, no `.claude/dev/` trace, and no
 * location of a security finding. render-pr-body.js runs them on the body it
 * rendered, whose reviewer text `reviewerTextCleaner` has already cleaned,
 * so in practice they hold the model's prose to them. `reports` are the
 * run's validated code-review/v1 reports. The location checks read
 * `proseText` (default: `markdown`; render-pr-body.js passes the body less
 * the "changed harness file" items it generates from the diff): a security finding's
 * `path:LINE` may not appear there (unless a non-security finding has the
 * same location), nor the file of one with no line; and any
 * security finding's file may not appear in `privateText` (the model's own
 * Needs human review items). A file a non-security finding names is exempt
 * from both file checks. Any report marking an ID security makes it one.
 * Returns the errors.
 */
function checkProse(markdown, options = {}) {
  const errors = [];
  errors.push(...scanForSecrets(markdown, options.repoDir === undefined ? null : options.repoDir));
  const lines = String(markdown).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (DEV_TASKS_LEAK_RE.test(lines[i])) {
      errors.push(`Dev-tasks leak (line ${i + 1}): a PR description carries zero trace of .claude/dev/`);
    }
  }
  const findings = (options.reports || []).flatMap((r) => (r && r.findings) || []).filter((f) => f.file);
  // A finding any report marked security stays one: no copy of it exempts its location.
  const secIds = new Set(findings.filter((f) => f.security).map((f) => f.id));
  const nonSec = findings.filter((f) => !secIds.has(f.id));
  const nonSecLocs = new Set(nonSec.map(locationText));
  const nonSecFiles = new Set(nonSec.map((f) => f.file));
  const proseText = options.proseText === undefined ? markdown : options.proseText;
  const reported = new Set();
  for (const f of findings.filter((x) => x.security)) {
    const l = locationText(f);
    if (f.line && proseText && !nonSecLocs.has(l) && !reported.has(l) && mentionsLocation(proseText, l)) {
      reported.add(l);
      errors.push(`The PR body names the location of a ${f.severity} security finding (${f.id}); keep it in the ship report`);
    }
    if (!f.line && proseText && !nonSecFiles.has(f.file) && !reported.has(f.file) && mentionsLocation(proseText, f.file)) {
      reported.add(f.file);
      errors.push(`The PR body names the file of a ${f.severity} security finding (${f.id}); keep it in the ship report`);
    }
    if (options.privateText && !nonSecFiles.has(f.file) && !reported.has(f.file) && mentionsLocation(options.privateText, f.file)) {
      reported.add(f.file);
      errors.push(`A Needs human review item names the file of a ${f.severity} security finding (${f.id}); keep it in the ship report`);
    }
  }
  return errors;
}

function printHelp() {
  console.log(`Usage:
  node check-pr-body.js --body-file <path> [--review-file <code-reviewer report> ...] [--repo <dir>] [--json]

Checks a PR body's prose: no secret (patterns and .env* values), no
.claude/dev/ trace, and no location of a security finding from the given
code-reviewer reports (code-review/v1 JSON or the reviewer's reply). The
body itself is rendered by render-pr-body.js, which runs these checks too.`);
}

function main(argv) {
  const opts = { reviewFiles: [], json: false };
  try {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      const need = () => {
        if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Error(`${a} needs a value`);
        return argv[++i];
      };
      if (a === '--help' || a === '-h') {
        printHelp();
        return 0;
      } else if (a === '--json') opts.json = true;
      else if (a === '--body-file') opts.bodyFile = need();
      else if (a === '--repo') opts.repoDir = need();
      else if (a === '--review-file') opts.reviewFiles.push(need());
      else throw new Error(`Unknown argument: ${a}`);
    }
    if (!opts.bodyFile) throw new Error('--body-file is required');
    for (const f of [opts.bodyFile, ...opts.reviewFiles]) if (!fs.existsSync(f)) throw new Error(`file not found: ${f}`);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    return 2;
  }
  let repoDir = null;
  try {
    repoDir = resolveRepoRoot(opts.repoDir || null, { requireGit: false });
  } catch (err) {
    console.error(`Error: ${err.message}`);
    return 2;
  }
  const errors = [];
  const reports = [];
  for (const f of opts.reviewFiles) {
    try {
      const res = loadReport(f, { repoRoot: repoDir });
      reports.push(res.report);
    } catch (err) {
      errors.push(`${f}: ${err.message}`);
    }
  }
  errors.push(...checkProse(fs.readFileSync(opts.bodyFile, 'utf8'), { repoDir, reports }));
  if (opts.json) console.log(JSON.stringify({ ok: errors.length === 0, errors }, null, 2));
  else if (errors.length === 0) console.log('OK: PR description prose passed all checks');
  else {
    console.log(`FAIL: PR description failed ${errors.length} check(s):`);
    for (const e of errors) console.log(`- ${e}`);
  }
  return errors.length === 0 ? 0 : 1;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = {
  NON_CODE_EXTS,
  NON_CODE_BASENAMES,
  DOCS_ONLY_EXCLUDED_EXTS,
  DOCS_ONLY_EXCLUDED_BASENAMES,
  HARNESS_BASENAMES,
  NON_DOCS_MODES,
  DEV_TASKS_LEAK_RE,
  redactLocation,
  scanForSecrets,
  isHarnessFile,
  isAgentOrSkillPrompt,
  isNonCodeFile,
  isDocsOnlyFile,
  parseRawDiff,
  isDocsOnlyEntry,
  MD_AS_CODE_CONFIG_RE,
  findMdAsCodeConfigs,
  isDocsOnlyDiff,
  resolveRepoRoot,
  findEnvFiles,
  extractEnvSecrets,
  matchesSecretContext,
  scanForSecrets,
  mentionsLocation,
  getChangedEntries,
  checkProse,
  main,
};
