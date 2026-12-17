#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  DIMENSIONS,
  SEVERITY_RANK,
  RISK_FLAGS,
  parseResult,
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

const SOURCE_TO_GATE = {
  'code-reviewer': 'Code review',
  '/code-review': 'Code review (built-in)',
  '/security-review': 'Security (built-in)',
};

const NON_REVIEWER_SOURCE_TO_GATE = {
  tests: 'Tests',
  'runtime-verification': 'Runtime verification',
  verify: 'Runtime verification',
};

const ALL_SOURCE_TO_GATE = {
  ...SOURCE_TO_GATE,
  ...NON_REVIEWER_SOURCE_TO_GATE,
};

const REVIEWING_GATES = new Set([
  'Code review',
  'Code review (built-in)',
  'Security (built-in)',
]);

const SECURITY_SOURCES = new Set([
  '/security-review',
]);

const ALLOWED_UNRESOLVED_REASON_RE =
  /(?:not contained:\s*(?:scope|contract|size)\s*(?:—|--|-)|awaiting author decision|author chose to proceed|stopped after 2 fix rounds|cleanup fix not confirmed|found by the closing review|not attempted:\s*run stopped at|release shipped without a fix PR)/i;

const REQUIRED_SECTIONS = [
  'Summary',
  'Risk Assessment',
  'Changes',
  'Testing',
  'Screenshots / Output',
  'Notes for Reviewers',
  'Checklist',
];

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

function validateSecurityEntryPrivacy(rest, entryLabel, errors) {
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
}

// A `code-reviewer` finding bullet: `- **[SEV]** [security] (<sources>) <rest>`.
const REVIEW_FINDING_RE =
  /^(?:-|\*)\s+\*\*\[(CRITICAL|HIGH|MEDIUM|LOW)\]\*\*\s*(\[security\]\s*)?\(([^)\n]+)\)\s*(.*)$/;

/**
 * A Resolved entry names its fix commit as "fixed in <sha>" (also "resolved",
 * "removed" or "reverted", "in" or "by", the SHA in backticks or bold, or
 * after "commit", "commits" or "the fix commit"). A bare run of hex digits elsewhere in the text, such as an
 * issue number or a word like "defaced", is not a fix commit.
 * Kept in step with ship-context.js.
 */
const FIX_COMMIT_RE = /\b(?:fixed|resolved|removed|reverted)\s+(?:in|by)\s+(?:(?:the\s+)?(?:fix\s+|cleanup\s+)?commits?\s+)?[`*]*[0-9a-f]{7,40}[`*]*(?![0-9a-z])/i;

/**
 * The ID and location at the head of a finding's text, right after its
 * sources: `F<n> path:LINE — what is wrong`. Returns `{ id, path, line }`:
 * `id` is `F<n>` or null, `line` is `LINE`, `LINE-LINE` or null, and
 * `path` is null when the finding names no location.
 * The path is the first token, optionally in backticks, with any characters
 * and no extension needed (`Dockerfile:12`, `app/[id]/page.tsx:10`), and a
 * leading `./` dropped. A token without a `/` or a `:LINE` counts only when
 * the ` — ` separator follows it (a marker such as `(harness)` may sit
 * between), so a finding with no location never takes a word of its prose.
 * An absolute path runs to the separator, so it may hold a space. Wrapping
 * `*`, quotes, `()` or `[]`, trailing punctuation and a `:COL` after the
 * line are dropped, so `**lib/db.js:2**` and `lib/db.js:2:5` keep line 2.
 * Kept in step with ship-context.js.
 */
function parseFindingHead(text) {
  const idMatch = String(text).match(/^\s*(F\d+)(?=\s|$)/);
  const id = idMatch ? idMatch[1] : null;
  const none = { id, path: null, line: null };
  const sep = /^\s*(?:\([^()\n]*\)\s*)?(?:(?:—|–|--?)(?=\s|$)|$)/;
  const rest = String(text).slice(idMatch ? idMatch[0].length : 0).replace(/^\s+/, '');
  let token = null;
  let after = '';
  const ticked = rest.match(/^`([^`\n]+)`/);
  if (ticked) {
    token = ticked[1].trim();
    after = rest.slice(ticked[0].length);
  } else {
    const word = rest.match(/^[^\s`—–]+/);
    if (!word) return none;
    token = word[0];
    after = rest.slice(token.length);
    const abs = rest.match(/^(\/[^`\n]*?)\s+(?=(?:\([^()\n]*\)\s*)?(?:—|–|--?)(?:\s|$))/);
    if (token.startsWith('/') && !sep.test(after) && abs) {
      token = abs[1];
      after = rest.slice(token.length);
    }
  }
  for (let prev = null; prev !== token; ) {
    prev = token;
    token = token
      .replace(/[,;:.]+$/, '')
      .replace(/^\*+|\*+$/g, '')
      .replace(/^\(([^()]*)\)$|^\[([^[\]]*)\]$|^"([^"]*)"$|^'([^']*)'$/, (_, a, b, c, d) => a ?? b ?? c ?? d);
  }
  if (!token || /^(?:n\/a|none|-+)$/i.test(token)) return none;
  if (!sep.test(after) && !/\/|:\d+(?:-\d+)?(?::\d+)?$/.test(token)) return none;
  const m = token.match(/^(.+?)(?::(\d+(?:-\d+)?)(?::\d+)?)?$/);
  const file = m[1].replace(/^(?:\.\/)+/, '');
  return file ? { id, path: file, line: m[2] || null } : none;
}

/**
 * Roots an absolute location may start with, without the leading `/`:
 * the repo path as given and as resolved through links.
 */
function repoRoots(repoDir) {
  if (!repoDir) return [];
  const roots = new Set([path.resolve(repoDir)]);
  try {
    roots.add(fs.realpathSync(repoDir));
  } catch {
    // keep the path as given
  }
  return [...roots].map((r) => r.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, ''));
}

/**
 * The longest trailing part of `location`'s path that names a file under
 * `repoDir` (`mnt/other/checkout/docs/README.md:5` -> `docs/README.md:5`), or
 * null. Only the longest counts, so while the finding's file exists a
 * same-named file higher up (`README.md`) never stands in for it. If the file
 * is gone (deleted on the branch), a shorter tail can match another file:
 * that errs toward blocking a body, never toward leaking a location.
 */
function existingRepoSuffix(location, repoDir) {
  if (!repoDir) return null;
  const [file, ...line] = location.split(':');
  const parts = file.split('/');
  for (let i = 0; i < parts.length; i++) {
    const rest = parts.slice(i);
    if (rest.some((p) => p === '..' || p === '.')) continue;
    try {
      if (fs.statSync(path.join(repoDir, ...rest)).isFile()) {
        return [rest.join('/'), ...line].join(':');
      }
    } catch {
      // not in the repo; try a shorter tail
    }
  }
  return null;
}

/**
 * Parse the finding bullets of `code-reviewer` reports. A finding is security
 * when it carries `[security]` or names a SECURITY_SOURCES source. Its location
 * is the `path:LINE` right after the sources (parseFindingHead), or null. An
 * absolute path is reduced to its repo-relative form: by stripping the repo
 * root, else to the longest tail that names a file in `repoDir` (a checkout
 * at another path).
 */
function parseReviewFindings(reviewMarkdown, repoDir) {
  const roots = repoRoots(repoDir);
  const findings = [];
  for (const section of ['Introduced', 'Existing', 'Resolved']) {
    // The heading may carry a note, e.g. `### Resolved (re-review only)`.
    const heading = new RegExp(`^###\\s+${section}\\b[^\\n]*$`, 'm').exec(reviewMarkdown);
    if (!heading) continue;
    const after = reviewMarkdown.slice(heading.index + heading[0].length);
    const next = /^#{1,3}\s+/m.exec(after);
    const text = next ? after.slice(0, next.index) : after;
    const bullets = [];
    let margin = 0; // indent of the bullet that opened the current finding
    for (const raw of text.split(/\r?\n/)) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const indent = raw.length - raw.trimStart().length;
      // A line indented deeper than its finding's bullet is part of the
      // finding, a nested list of details included, unless it opens with a
      // severity. Kept in step with reviewBullets in ship-context.js, so
      // both scripts read the same text (fix commit, `Disputed:`, a
      // reverted SHA) for a finding.
      if (bullets.length > 0 && indent > margin && !/^(?:-|\*)\s+\*\*\[/.test(trimmed)) {
        bullets[bullets.length - 1] += ` ${trimmed}`;
      } else if (/^(?:-|\*)\s+/.test(trimmed)) {
        bullets.push(trimmed);
        margin = indent;
      }
    }
    for (const line of bullets) {
      const m = line.match(REVIEW_FINDING_RE);
      if (!m) continue;
      const sources = m[3]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const head = parseFindingHead(m[4]);
      let location = head.path && (head.line ? `${head.path}:${head.line}` : head.path);
      if (location && location.startsWith('/')) {
        location = location.replace(/^\/+/, '');
        const root = roots.find((r) => location.startsWith(`${r}/`));
        if (root) location = location.slice(root.length + 1);
        else location = existingRepoSuffix(location, repoDir) || location;
      }
      findings.push({
        section,
        severity: m[1],
        // A misplaced tag (anywhere after the sources and before the
        // ` — ` separator) still marks a security finding. Kept in step
        // with ship-context.js.
        isSecurity:
          Boolean(m[2]) ||
          /^(?:(?!\s(?:—|–|--?)(?:\s|$)).)*?(?<=^|\s)`?\[security\]`?(?=\s|$)/i.test(m[4]) ||
          sources.some((s) => SECURITY_SOURCES.has(s)),
        id: head.id,
        location,
        disputed: /\bdisputed:\s*\S/i.test(m[4]),
        text: m[4],
      });
    }
  }
  return findings;
}

/**
 * Whether `text` names `loc` (`path` or `path:LINE`), including at the end of
 * a sentence: a trailing `.` ends the sentence, not the path.
 */
function mentionsLocation(text, loc) {
  const escaped = loc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![A-Za-z0-9_./-])(?:\\./)?${escaped}(?![0-9A-Za-z_/-]|\\.[0-9A-Za-z_])`).test(text);
}

/** Whether `text` names one of `shas` (a 7+ hex digit SHA, short or long). */
function namesCommit(text, shas) {
  if (shas.length === 0) return false;
  const tokens = String(text).toLowerCase().match(/\b[0-9a-f]{7,40}\b/g) || [];
  return tokens.some((t) =>
    shas.some((sha) => {
      const s = sha.toLowerCase();
      return t.startsWith(s) || s.startsWith(t);
    })
  );
}

/**
 * Carry the record of open introduced findings (first grades) through one
 * report, in run order, matching findings by ID (`F<n>`). `state` is the
 * previous call's result, or `{}` before the first report. A record finding
 * is closed when its ID is under Introduced at the same or a higher severity
 * or under Resolved naming its fix commit, keeping `[security]`. Otherwise
 * (Existing, a lower grade, or gone) it is `unmatched` and stays in the
 * record at its first grade, taking the place of a lower Introduced entry
 * with its ID, so it counts once. An ID not in the record is a new finding.
 * Also returned: Introduced and Resolved entries with no ID (`missing`), an
 * ID already used in the same report (`duplicates`), and an ID an earlier
 * report used under Introduced or Resolved that is no longer open, a resolved
 * one (`reused`): a new finding takes a new number. A Resolved line repeated
 * from an earlier report is not a reuse. Kept in step with ship-context.js.
 */
function carryRecord(state, entries) {
  const rank = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
  const record = state.record || [];
  const seen = new Set(state.seen || []);
  const open = new Set(record.map((r) => r.id).filter(Boolean));
  const byId = new Map();
  const missing = [];
  const duplicates = [];
  const reused = [];
  for (const e of entries) {
    if (!e.id) {
      if (e.section !== 'Existing') missing.push(e);
    } else if (byId.has(e.id)) {
      duplicates.push(e);
    } else {
      byId.set(e.id, e);
      if (e.section !== 'Resolved' && seen.has(e.id) && !open.has(e.id)) reused.push(e);
    }
  }
  const unmatched = record.filter((r) => {
    const e = r.id ? byId.get(r.id) : null;
    const closes = e && (e.section === 'Introduced' || (e.section === 'Resolved' && e.fixCommit));
    return !(closes && rank[e.severity] >= rank[r.severity] && (e.security || !r.security));
  });
  const left = [...unmatched];
  const next = [];
  for (const e of entries) {
    if (e.section !== 'Introduced') continue;
    const i = e.id && byId.get(e.id) === e ? left.findIndex((r) => r.id === e.id) : -1;
    if (i < 0) {
      next.push(e);
      continue;
    }
    const r = left.splice(i, 1)[0];
    const severity = rank[r.severity] > rank[e.severity] ? r.severity : e.severity;
    next.push({ ...e, severity, security: r.security || e.security });
  }
  for (const [id, e] of byId) if (e.section !== 'Existing') seen.add(id);
  return { record: [...next, ...left], seen: [...seen], unmatched, missing, duplicates, reused };
}

/**
 * The open introduced findings after the run's reports, walked in run order
 * (first review, re-reviews, closing review) with carryRecord, which matches
 * findings by ID: a finding's first grade holds until a report lists its ID
 * under Resolved with its fix commit. A later Existing entry or a lower grade
 * does not close it. A finding with no location still counts. An entry that
 * names a reverted commit (`reverted`: SHAs of cleanup commits ship mode took
 * back after the closing review) is skipped: the revert removed the defect
 * that commit introduced, and reopened the finding it was fixing. Returns
 * `{ open, errors }`: with more than one report, an Introduced or Resolved
 * finding with no ID is an error (there is no fallback match), as is an ID
 * repeated within a report or reused after it was resolved.
 */
function openFindings(reviewMarkdowns, repoDir, reverted = []) {
  let state = {};
  const errors = [];
  reviewMarkdowns.forEach((review, i) => {
    const entries = parseReviewFindings(review, repoDir)
      .filter((f) => !namesCommit(f.text, reverted))
      .map((f) => ({
        section: f.section,
        severity: f.severity,
        security: f.isSecurity,
        id: f.id,
        fixCommit: FIX_COMMIT_RE.test(f.text),
        disputed: f.disputed,
      }));
    state = carryRecord(state, entries);
    const which = `code-reviewer report ${i + 1} of ${reviewMarkdowns.length}`;
    if (reviewMarkdowns.length > 1 && state.missing.length > 0) {
      errors.push(
        `${which} has ${state.missing.length} Introduced or Resolved finding(s) with no ID (F<n> right after the sources): findings are matched across a run's reports by ID only, so every report of the run needs them`
      );
    }
    for (const id of new Set(state.duplicates.map((e) => e.id))) {
      errors.push(`${which} puts ${id} on more than one finding: IDs are unique within a report`);
    }
    for (const e of state.reused) {
      errors.push(`${which} reuses ${e.id}, a finding an earlier report resolved: a new finding takes a new, unused ID`);
    }
  });
  return { open: state.record || [], errors };
}

/** Open introduced findings per severity, security ones or the rest. */
function countOpen(open, security) {
  const want = Object.fromEntries(Object.keys(SEVERITY_RANK).map((s) => [s, 0]));
  for (const f of open) {
    if (f.security === security) want[f.severity] += 1;
  }
  return want;
}

/**
 * Cross-check the PR body against the run's `code-reviewer` reports, so a
 * security finding stays private even when the body drops its `[security]`
 * tag: no security finding's `path:LINE` anywhere in the body, no bare path of
 * one in Needs human review or Unresolved findings (unless a non-security
 * finding shares it), one private-form Unresolved bullet per open
 * introduced security finding at each severity, and one reviewing-gate
 * Unresolved bullet per open introduced finding of any other kind (see
 * countOpen).
 * Needs human review may name a changed harness file that holds a security
 * finding: `--base` requires it there, and the diff already shows the file
 * changed. Its `path:LINE` stays forbidden everywhere.
 */
function checkReviewSecurity(markdown, reviewMarkdowns, context, errors) {
  const findings = reviewMarkdowns.flatMap((r) => parseReviewFindings(r, context.repoDir));
  const security = findings.filter((f) => f.isSecurity && f.location);
  const nonSecurity = findings.filter((f) => !f.isSecurity && f.location);
  const nonSecLocs = new Set(nonSecurity.map((f) => f.location));
  const nonSecFiles = new Set(nonSecurity.map((f) => f.location.split(':')[0]));
  const harnessFiles = new Set(context.changedHarnessFiles || []);
  const privateText = `${context.nhrText || ''}\n${context.unresSection || ''}`;
  const unresText = context.unresSection || '';

  const reported = new Set();
  for (const f of security) {
    const file = f.location.split(':')[0];
    const label = `${f.severity} security finding from the code-reviewer report`;
    if (
      f.location !== file &&
      !nonSecLocs.has(f.location) &&
      mentionsLocation(markdown, f.location) &&
      !reported.has(f.location)
    ) {
      reported.add(f.location);
      errors.push(
        `PR body names the file:line of a ${label} (keep its location in the ship report)`
      );
    }
    const checked = harnessFiles.has(file) ? unresText : privateText;
    if (!nonSecFiles.has(file) && mentionsLocation(checked, file) && !reported.has(file)) {
      reported.add(file);
      errors.push(
        `Needs human review or Unresolved findings names the file of a ${label} (keep its location in the ship report)`
      );
    }
  }

  if (context.unres.isNotReviewed) return;
  const { open, errors: idErrors } = openFindings(reviewMarkdowns, context.repoDir, context.revertedCommits || []);
  errors.push(...idErrors);
  if (
    open.some((f) => f.disputed) &&
    !/\bdisputed\b/i.test(context.nhrText || '')
  ) {
    errors.push(
      'code-reviewer disputes the grade of an open introduced finding: say so on Needs human review ("disputed"), with its argument beside the Unresolved entry (a security one in the ship report only)'
    );
  }
  const want = countOpen(open, true);
  const wantOther = countOpen(open, false);
  for (const severity of Object.keys(SEVERITY_RANK)) {
    const have = context.unres.entries.filter(
      (e) => e.isSecurity && e.severity === severity
    ).length;
    if (have < want[severity]) {
      errors.push(
        `code-reviewer reports ${want[severity]} open introduced ${severity} security finding(s), but Unresolved findings has ${have} in the private form "- [${severity}] (sources) — security finding, details shared privately"`
      );
    }
    const haveOther = context.unres.entries.filter(
      (e) =>
        !e.isSecurity &&
        e.severity === severity &&
        e.sources.some((s) => Object.prototype.hasOwnProperty.call(SOURCE_TO_GATE, s))
    ).length;
    if (haveOther < wantOther[severity]) {
      errors.push(
        `code-reviewer reports ${wantOther[severity]} open introduced ${severity} finding(s) that are not security findings, but Unresolved findings lists ${haveOther} from a reviewing gate`
      );
    }
  }
}

/**
 * Check every `- [SEV] (sources) ...` bullet appearing after the first blank
 * line in `### Unresolved findings` so security finding details can never slip
 * past the blank-line cutoff (including under `--outside-ship-mode`).
 */
function checkTrailingSecurityPrivacy(sectionText, errors) {
  if (!sectionText) return;
  const rawLines = sectionText.split(/\r?\n/);
  let i = 0;
  while (i < rawLines.length && rawLines[i].trim() === '') i++;
  while (i < rawLines.length && rawLines[i].trim() !== '') i++;
  if (i >= rawLines.length) return;

  const isBullet = (s) => /^(?:-|\*)\s+/.test(s);
  const trailingBullets = [];
  for (; i < rawLines.length; i++) {
    const trimmed = rawLines[i].trim();
    if (!trimmed) continue;
    if (isBullet(trimmed)) {
      trailingBullets.push(trimmed);
    } else if (trailingBullets.length > 0 && /^\s+/.test(rawLines[i])) {
      trailingBullets[trailingBullets.length - 1] += ` ${trimmed}`;
    }
  }

  let idx = 0;
  for (const line of trailingBullets) {
    const m = line.match(/^(?:-|\*)\s+\[(CRITICAL|HIGH|MEDIUM|LOW)\]\s+\(([^)\n]+)\)\s*(.*)$/);
    if (!m) continue;
    idx++;
    const sources = m[2]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const rest = m[3];
    const isSecurity =
      sources.some((s) => SECURITY_SOURCES.has(s)) ||
      /\[security\]|security finding/i.test(rest);
    if (isSecurity) {
      validateSecurityEntryPrivacy(
        rest,
        `Unresolved findings trailing entry #${idx}`,
        errors
      );
    }
  }
}

/**
 * Parse ### Unresolved findings entries and check format, security privacy, and reasons.
 */
function parseAndCheckUnresolved(sectionText, options = {}) {
  const errors = [];
  const entries = [];
  let isNone = false;
  let isNotReviewed = false;

  if (sectionText === null) {
    errors.push('Missing `### Unresolved findings` section');
    return { entries, isNone, isNotReviewed, errors };
  }

  const lines = extractUnresolvedBlockLines(sectionText);

  if (lines.length === 0) {
    errors.push('`### Unresolved findings` section is empty (write "None" when no findings remain)');
    return { entries, isNone, isNotReviewed, errors };
  }

  if (lines.length === 1 && /^none\.?$/i.test(lines[0])) {
    isNone = true;
    if (options.reviewFailed) {
      errors.push(
        'Independent review failed: `### Unresolved findings` must be the single `- not reviewed: independent review failed twice` line'
      );
    }
    checkTrailingSecurityPrivacy(sectionText, errors);
    return { entries, isNone, isNotReviewed, errors };
  }

  if (
    lines.length === 1 &&
    /^(?:-|\*)\s+not reviewed:\s+independent review failed twice(?:\s*\([^)]+\))?\s*$/i.test(
      lines[0]
    )
  ) {
    isNotReviewed = true;
    checkTrailingSecurityPrivacy(sectionText, errors);
    return { entries, isNone, isNotReviewed, errors };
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
      '`### Unresolved findings` must be "None", the `not reviewed` line, or `- [SEVERITY] (sources) ...` bullets'
    );
    checkTrailingSecurityPrivacy(sectionText, errors);
    return { entries, isNone, isNotReviewed, errors };
  }

  for (let idx = 0; idx < bulletLines.length; idx++) {
    const line = bulletLines[idx];
    const entryLabel = `Unresolved findings entry #${idx + 1}`;
    if (/^(?:-|\*)\s+not reviewed:/i.test(line)) {
      isNotReviewed = true;
      if (bulletLines.length > 1) {
        errors.push(
          'When independent review failed, `### Unresolved findings` must contain only the single `not reviewed` line and name no individual findings'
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
      if (!Object.prototype.hasOwnProperty.call(ALL_SOURCE_TO_GATE, src)) {
        errors.push(
          `${entryLabel} names unknown source "${src}" (expected one of: ${Object.keys(ALL_SOURCE_TO_GATE).join(', ')})`
        );
      }
    }

    const isSecurity =
      sources.some((s) => SECURITY_SOURCES.has(s)) ||
      /\[security\]|security finding/i.test(rest);

    if (isSecurity) {
      validateSecurityEntryPrivacy(rest, entryLabel, errors);
    } else if (!options.outsideShipMode) {
      if (!ALLOWED_UNRESOLVED_REASON_RE.test(rest)) {
        errors.push(
          `${entryLabel} is missing a valid fix-loop reason`
        );
      }
    }

    entries.push({ severity, sources, rest, isSecurity, line });
  }

  checkTrailingSecurityPrivacy(sectionText, errors);

  if (options.reviewFailed && !isNotReviewed) {
    errors.push(
      'Independent review failed: `### Unresolved findings` must be the single `- not reviewed: independent review failed twice` line'
    );
  }

  return { entries, isNone, isNotReviewed, errors };
}

/**
 * Extract the full `**Needs human review:**` paragraph without eating newlines
 * into the next heading, joining wrapped continuation lines.
 */
function extractNeedsHumanReview(markdown) {
  const lines = String(markdown || '').split(/\r?\n/);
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

function formatNormalizedGateResult(raw, dim) {
  const parsed = parseResult(raw, dim);
  if (!parsed.valid) return 'invalid';
  if (parsed.status === 'ISSUES') return `ISSUES (${parsed.severity})`;
  if (parsed.status === 'N/A' && parsed.inapplicable) return 'N/A — docs-only diff';
  return parsed.status;
}

function mentionsHarnessFile(text, filePath) {
  const escaped = escapeRegex(filePath);
  const re = new RegExp(
    `(?<![A-Za-z0-9_./\\\\-])${escaped}(?!(?:[A-Za-z0-9_/-]|\\.[A-Za-z0-9_-]))`
  );
  return re.test(text);
}

/**
 * Get changed files from git diff <base>...<head>.
 */
function getChangedFiles(repoDir, baseBranch, headRef = 'HEAD') {
  return getChangedEntries(repoDir, baseBranch, headRef).map((e) => e.path);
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
 * Get changed harness files from git diff <base>...<head>.
 */
function getChangedHarnessFiles(repoDir, baseBranch, headRef = 'HEAD') {
  return getChangedFiles(repoDir, baseBranch, headRef).filter(isHarnessFile);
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

  // 5. Changes section: New behavior or explicit No [intended] behavior change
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

  // 8. Unresolved findings parsing & checks
  const unresSection = extractSection(markdown, 3, 'Unresolved findings');
  const unres = parseAndCheckUnresolved(unresSection, {
    reviewFailed: options.reviewFailed,
    outsideShipMode: options.outsideShipMode,
  });
  errors.push(...unres.errors);

  // The CLI always passes reviewMarkdowns. In ship or release mode, a
  // `Code review` verdict means a code-reviewer report exists, and without it
  // the security-privacy cross-check below would pass silently.
  const codeReviewRow = parseResult(riskParsed.gates['Code review'] || '', 'Code review');
  if (
    Array.isArray(options.reviewMarkdowns) &&
    options.reviewMarkdowns.length === 0 &&
    !options.outsideShipMode &&
    !options.reviewFailed &&
    codeReviewRow.valid &&
    (codeReviewRow.status === 'PASS' || codeReviewRow.status === 'ISSUES')
  ) {
    errors.push(
      'Code review has a verdict but no code-reviewer report was given: pass every report of the run as --review-file (or --outside-ship-mode when commit-push-pr ship or release mode is not running)'
    );
  }

  // 9. Risk table <-> Unresolved findings agreement (ship mode only).
  // Reviewing gates enforce exact bidirectional agreement; Tests and Runtime
  // verification enforce forward agreement only (an Unresolved entry naming
  // them must match an ISSUES row, while Tests ISSUES from a pre-existing base
  // failure may leave Unresolved findings as "None" and live on Needs human review).
  if (!options.outsideShipMode && !unres.isNotReviewed && riskComputed.ok) {
    const highestByGate = {};
    for (const entry of unres.entries) {
      for (const src of entry.sources) {
        const gate = ALL_SOURCE_TO_GATE[src];
        if (!gate) continue;
        const prev = highestByGate[gate];
        if (!prev || SEVERITY_RANK[entry.severity] > SEVERITY_RANK[prev]) {
          highestByGate[gate] = entry.severity;
        }
      }
    }

    for (const gate of DIMENSIONS) {
      const rowParsed = parseResult(riskParsed.gates[gate] || '', gate);
      const rowStatus = formatNormalizedGateResult(riskParsed.gates[gate] || '', gate);
      const isIssues = rowParsed.valid && rowParsed.status === 'ISSUES';
      const expectedSev = highestByGate[gate] || null;

      if (isIssues && !expectedSev) {
        if (REVIEWING_GATES.has(gate)) {
          errors.push(
            `Risk table / Unresolved mismatch: "${gate}" reads "${rowStatus}" but no Unresolved findings entry names that gate`
          );
        }
      } else if (isIssues && expectedSev && rowParsed.severity !== expectedSev) {
        errors.push(
          `Risk table / Unresolved mismatch: "${gate}" reads "${rowStatus}" but highest Unresolved finding for it is ${expectedSev}`
        );
      } else if (!isIssues && expectedSev) {
        errors.push(
          `Risk table / Unresolved mismatch: Unresolved findings name "${gate}" (${expectedSev}) but its row reads "${rowStatus}" instead of "ISSUES (${expectedSev})"`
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
      const parsed = parseResult(riskParsed.gates[dim] || '', dim);
      if (!parsed.valid) continue;
      if (parsed.status === 'NOT RUN' || (parsed.status === 'N/A' && !parsed.inapplicable)) {
        needsHumanReasons.push(`gate "${dim}" is ${parsed.status}`);
      } else if (dim === 'Tests' && parsed.status === 'ISSUES') {
        needsHumanReasons.push(`Tests gate is ISSUES (${parsed.severity})`);
      } else if (
        parsed.status === 'ISSUES' &&
        SEVERITY_RANK[parsed.severity] >= SEVERITY_RANK.MEDIUM
      ) {
        needsHumanReasons.push(`gate "${dim}" is ISSUES (${parsed.severity})`);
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
  if (options.reviewFailed || unres.isNotReviewed) {
    needsHumanReasons.push('independent review failed twice');
    if (riskComputed.ok) {
      for (const gate of REVIEWING_GATES) {
        const parsed = parseResult(riskParsed.gates[gate] || '', gate);
        if (parsed.valid && (parsed.status === 'PASS' || parsed.status === 'ISSUES')) {
          errors.push(
            `Independent review failed: reviewing gate "${gate}" cannot read "${formatNormalizedGateResult(riskParsed.gates[gate] || '', gate)}" (expected NOT RUN or N/A)`
          );
        }
      }
    }
  }
  if (options.existingCriticalSecurity) {
    needsHumanReasons.push('existing critical security issue');
  }

  // An inapplicable N/A row is only as good as the diff behind it, so it
  // needs --base to check the diff is docs-only.
  if (!options.baseBranch) {
    for (const dim of DIMENSIONS) {
      const parsed = parseResult(riskParsed.gates[dim] || '', dim);
      if (parsed.valid && parsed.status === 'N/A' && parsed.inapplicable) {
        errors.push(
          `Gate "${dim}" uses inapplicable N/A (docs-only/non-code diff): pass --base to verify docs-only scope`
        );
      }
    }
  }

  // Changed harness files & docs-only gate scope check (when --base is supplied)
  let changedHarnessFiles = [];
  if (options.baseBranch) {
    if (!repoDir) {
      errors.push(
        `Could not diff against base "${options.baseBranch}": repository directory is unavailable`
      );
    } else {
      let changedEntries = null;
      try {
        changedEntries = getChangedEntries(
          repoDir,
          options.baseBranch,
          options.headRef
        );
      } catch (err) {
        errors.push(`Could not diff against base "${options.baseBranch}": ${err.message}`);
      }
      if (changedEntries !== null) {
        changedHarnessFiles = changedEntries.map((e) => e.path).filter(isHarnessFile);
        const mdAsCode =
          findMdAsCodeConfigs(repoDir, options.headRef || 'HEAD').length > 0;
        if (!isDocsOnlyDiff(changedEntries, mdAsCode)) {
          for (const dim of DIMENSIONS) {
            const parsed = parseResult(riskParsed.gates[dim] || '', dim);
            if (parsed.valid && parsed.status === 'N/A' && parsed.inapplicable) {
              errors.push(
                `Gate "${dim}" cannot use inapplicable N/A (docs-only/non-code diff): diff against "${options.baseBranch}" is not a docs-only diff`
              );
            }
          }
        }
      }
    }
    for (const hf of changedHarnessFiles) {
      needsHumanReasons.push(`changed harness file ${hf}`);
      if (nhrText && !mentionsHarnessFile(nhrText, hf)) {
        errors.push(
          `Needs human review must name changed harness file "${hf}"`
        );
      }
    }
  }

  // Runs after the harness files are known: Needs human review may name them.
  if (options.reviewMarkdowns && options.reviewMarkdowns.length > 0) {
    checkReviewSecurity(
      markdown,
      options.reviewMarkdowns,
      {
        nhrText,
        unresSection,
        unres,
        repoDir,
        changedHarnessFiles,
        revertedCommits: options.revertedCommits,
      },
      errors
    );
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
    reviewFailed: false,
    reviewFiles: [],
    revertedCommits: [],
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
    } else if (arg === '--review-failed') {
      opts.reviewFailed = true;
    } else if (arg === '--review-file') {
      const file = argv[++i];
      if (!file || file.startsWith('--')) {
        throw new Error('--review-file requires a path');
      }
      opts.reviewFiles.push(file);
    } else if (arg === '--reverted') {
      const sha = argv[++i];
      if (!sha || !/^[0-9a-f]{7,40}$/i.test(sha)) {
        throw new Error('--reverted requires a commit SHA (7 to 40 hex digits)');
      }
      opts.revertedCommits.push(sha);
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
  --review-failed                Independent review failed twice (requires single not-reviewed line)
  --review-file <path>           A code-reviewer report from this run (repeatable, in run
                                 order: first review, re-reviews, closing review): keeps its
                                 security findings' locations out of the body and requires one
                                 Unresolved bullet per open introduced finding (private
                                 form for a security finding).
                                 Required in ship mode when the Code review row has a verdict
  --reverted <sha>               A cleanup commit reverted after the closing review (repeatable):
                                 report entries naming it leave the open-finding count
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
  opts.reviewMarkdowns = [];
  for (const file of opts.reviewFiles) {
    if (!fs.existsSync(file)) {
      console.error(`Error: file not found: ${file}`);
      return 2;
    }
    opts.reviewMarkdowns.push(fs.readFileSync(file, 'utf8'));
  }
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
  NON_CODE_EXTS,
  NON_CODE_BASENAMES,
  DOCS_ONLY_EXCLUDED_EXTS,
  DOCS_ONLY_EXCLUDED_BASENAMES,
  HARNESS_BASENAMES,
  NON_DOCS_MODES,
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
  extractSection,
  extractNeedsHumanReview,
  parseAndCheckUnresolved,
  parseFindingHead,
  parseReviewFindings,
  carryRecord,
  checkPrBody,
  main,
};
