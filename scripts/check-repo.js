#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SEVERITY_SCALE_TARGETS = [
  {
    file: 'skills/pr-description/SKILL.md',
    headingRe: /^###\s+Severity Scale\s*$/,
    stopRe: /^#{1,6}\s/,
  },
  {
    file: 'agents/code-reviewer.md',
    headingRe: /^##\s+Severity and Tags\s*$/,
    stopRe: /^(?:#{1,6}\s|Every finding is also tagged:)/,
  },
  {
    file: 'agents/finding-triage.md',
    headingRe: /^##\s+Severity Scale\s*$/,
    stopRe: /^#{1,6}\s/,
  },
];

const IGNORED_EVAL_DIRS = new Set(['results']);

/**
 * Strip an unquoted inline YAML comment (` # ...`) from a scalar value.
 */
function stripInlineComment(raw) {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inDouble) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "'") {
        if (raw[i + 1] === "'") {
          i++;
        } else {
          inSingle = false;
        }
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === '#' && (i === 0 || /\s/.test(raw[i - 1]))) {
      return raw.slice(0, i).trimEnd();
    }
  }
  return raw.trimEnd();
}

/**
 * Unquote a YAML scalar string and validate balanced quotes.
 */
function parseYamlScalar(raw) {
  const trimmed = stripInlineComment(raw).trim();
  if (trimmed === '') return { ok: true, value: '' };

  if (trimmed.startsWith("'")) {
    if (trimmed.length < 2 || !trimmed.endsWith("'")) {
      return { ok: false, error: `unclosed single-quoted scalar: ${trimmed}` };
    }
    const inner = trimmed.slice(1, -1);
    // Reject unescaped single quote inside single-quoted string
    for (let i = 0; i < inner.length; i++) {
      if (inner[i] === "'") {
        if (inner[i + 1] === "'") {
          i++;
        } else {
          return { ok: false, error: `unescaped single quote in scalar: ${trimmed}` };
        }
      }
    }
    return { ok: true, value: inner.replace(/''/g, "'") };
  }

  if (trimmed.startsWith('"')) {
    if (trimmed.length < 2 || !trimmed.endsWith('"')) {
      return { ok: false, error: `unclosed double-quoted scalar: ${trimmed}` };
    }
    let escaped = false;
    for (let i = 1; i < trimmed.length - 1; i++) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (trimmed[i] === '\\') {
        escaped = true;
      } else if (trimmed[i] === '"') {
        return { ok: false, error: `unescaped double quote in scalar: ${trimmed}` };
      }
    }
    if (escaped) {
      return { ok: false, error: `unclosed double-quoted scalar: ${trimmed}` };
    }
    const inner = trimmed.slice(1, -1).replace(/\\(.)/g, '$1');
    return { ok: true, value: inner };
  }

  return { ok: true, value: trimmed };
}

/**
 * Parse an inline YAML array like `[Read, Glob, 'Bash']`.
 */
function parseInlineArray(raw) {
  const trimmed = stripInlineComment(raw).trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    return { ok: false, error: `malformed inline YAML sequence: ${trimmed}` };
  }
  const inner = trimmed.slice(1, -1).trim();
  if (inner === '') return { ok: true, value: [] };

  const items = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let escaped = false;

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (inDouble) {
      current += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "'" && inner[i + 1] === "'") {
        current += "''";
        i++;
        continue;
      }
      if (ch === "'") inSingle = false;
      current += ch;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      current += ch;
    } else if (ch === '"') {
      inDouble = true;
      current += ch;
    } else if (ch === ',') {
      if (current.trim() === '') {
        return { ok: false, error: `empty item in inline YAML sequence: ${trimmed}` };
      }
      const parsed = parseYamlScalar(current);
      if (!parsed.ok) return parsed;
      items.push(parsed.value);
      current = '';
    } else {
      current += ch;
    }
  }
  if (inSingle || inDouble) {
    return { ok: false, error: `unclosed quote in inline YAML sequence: ${trimmed}` };
  }
  if (current.trim() !== '') {
    const parsed = parseYamlScalar(current);
    if (!parsed.ok) return parsed;
    items.push(parsed.value);
  }
  return { ok: true, value: items };
}

/**
 * Parse YAML frontmatter from a markdown file.
 * Supports top-level scalars, block scalars (> / |), inline/block arrays,
 * and nested mappings as used by plugin agents, skills, and evals.
 */
function parseFrontmatter(content) {
  const normalized = String(content || '').replace(/\r\n/g, '\n');
  if (!/^---\n/.test(normalized)) {
    return { ok: false, error: 'missing opening frontmatter delimiter (---)' };
  }

  const lines = normalized.split('\n');
  let closeIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === '---') {
      closeIdx = i;
      break;
    }
  }
  if (closeIdx === -1) {
    return { ok: false, error: 'missing closing frontmatter delimiter (---)' };
  }

  const fmLines = lines.slice(1, closeIdx);
  const data = Object.create(null);

  let i = 0;
  while (i < fmLines.length) {
    const line = fmLines[i];
    const lineNum = i + 2; // 1-based line number in file

    if (/^\s*$/.test(line) || /^\s*#/.test(line)) {
      i++;
      continue;
    }
    if (/^\t/.test(line)) {
      return { ok: false, error: `YAML tab indentation not allowed (line ${lineNum})` };
    }
    if (/^\s+/.test(line)) {
      return { ok: false, error: `unexpected indented line without parent key (line ${lineNum})` };
    }

    const keyMatch = line.match(/^([A-Za-z_][A-Za-z0-9_-]*):(.*)$/);
    if (!keyMatch) {
      return { ok: false, error: `invalid YAML frontmatter line (line ${lineNum}): ${line}` };
    }

    const key = keyMatch[1];
    const rest = keyMatch[2];
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      return { ok: false, error: `duplicate frontmatter key "${key}" (line ${lineNum})` };
    }
    if (rest.length > 0 && !/^\s/.test(rest)) {
      return { ok: false, error: `missing space after colon for key "${key}" (line ${lineNum})` };
    }

    const valueRaw = rest.trim();

    // Block scalar (> / >- / >+ / | / |- / |+)
    if (/^[>|][+-]?$/.test(valueRaw)) {
      const style = valueRaw[0];
      const blockLines = [];
      i++;
      while (i < fmLines.length) {
        const next = fmLines[i];
        if (next === '' || /^\s+$/.test(next)) {
          blockLines.push('');
          i++;
          continue;
        }
        if (/^\t/.test(next)) {
          return { ok: false, error: `YAML tab indentation not allowed (line ${i + 2})` };
        }
        if (/^ +/.test(next)) {
          blockLines.push(next.trim());
          i++;
          continue;
        }
        break;
      }
      while (blockLines.length > 0 && blockLines[blockLines.length - 1] === '') {
        blockLines.pop();
      }
      data[key] = style === '>' ? blockLines.join(' ').trim() : blockLines.join('\n').trim();
      continue;
    }

    // Empty value: inspect indented children (block sequence or nested mapping)
    if (valueRaw === '' || valueRaw.startsWith('#')) {
      const children = [];
      i++;
      while (i < fmLines.length) {
        const next = fmLines[i];
        if (/^\s*$/.test(next) || /^\s*#/.test(next)) {
          i++;
          continue;
        }
        if (/^\t/.test(next)) {
          return { ok: false, error: `YAML tab indentation not allowed (line ${i + 2})` };
        }
        if (/^ +/.test(next)) {
          children.push({ text: next, lineNum: i + 2 });
          i++;
          continue;
        }
        break;
      }

      if (children.length === 0) {
        data[key] = '';
        continue;
      }

      const firstTrimmed = children[0].text.trim();
      if (firstTrimmed.startsWith('-')) {
        const arr = [];
        for (const child of children) {
          const itemMatch = child.text.trim().match(/^-\s+(.*)$/);
          if (!itemMatch) {
            return {
              ok: false,
              error: `malformed YAML sequence item under "${key}" (line ${child.lineNum})`,
            };
          }
          const parsed = parseYamlScalar(itemMatch[1]);
          if (!parsed.ok) {
            return { ok: false, error: `${parsed.error} (line ${child.lineNum})` };
          }
          arr.push(parsed.value);
        }
        data[key] = arr;
      } else {
        const obj = Object.create(null);
        for (const child of children) {
          const nestedMatch = child.text.trim().match(/^([A-Za-z_][A-Za-z0-9_-]*):(.*)$/);
          if (!nestedMatch) {
            return {
              ok: false,
              error: `malformed nested YAML entry under "${key}" (line ${child.lineNum})`,
            };
          }
          const subKey = nestedMatch[1];
          if (Object.prototype.hasOwnProperty.call(obj, subKey)) {
            return {
              ok: false,
              error: `duplicate nested key "${key}.${subKey}" (line ${child.lineNum})`,
            };
          }
          const subRest = nestedMatch[2];
          if (subRest.length > 0 && !/^\s/.test(subRest)) {
            return {
              ok: false,
              error: `missing space after colon for "${key}.${subKey}" (line ${child.lineNum})`,
            };
          }
          const parsed = parseYamlScalar(subRest);
          if (!parsed.ok) {
            return { ok: false, error: `${parsed.error} (line ${child.lineNum})` };
          }
          obj[subKey] = parsed.value;
        }
        data[key] = obj;
      }
      continue;
    }

    // Inline sequence `[...]`
    if (valueRaw.startsWith('[')) {
      const parsed = parseInlineArray(valueRaw);
      if (!parsed.ok) {
        return { ok: false, error: `${parsed.error} (line ${lineNum})` };
      }
      data[key] = parsed.value;
      i++;
      continue;
    }

    // Scalar value
    const parsed = parseYamlScalar(valueRaw);
    if (!parsed.ok) {
      return { ok: false, error: `${parsed.error} (line ${lineNum})` };
    }
    data[key] = parsed.value;
    i++;
  }

  return { ok: true, data, body: lines.slice(closeIdx + 1).join('\n') };
}

/**
 * Compute a simple line-by-line diff between two line arrays using LCS.
 */
function diffLines(expectedLines, actualLines) {
  const m = expectedLines.length;
  const n = actualLines.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (expectedLines[i] === actualLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const out = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (expectedLines[i] === actualLines[j]) {
      out.push(`  ${expectedLines[i]}`);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push(`- ${expectedLines[i]}`);
      i++;
    } else {
      out.push(`+ ${actualLines[j]}`);
      j++;
    }
  }
  while (i < m) {
    out.push(`- ${expectedLines[i]}`);
    i++;
  }
  while (j < n) {
    out.push(`+ ${actualLines[j]}`);
    j++;
  }
  return out;
}

/**
 * 1. Check .claude-plugin/plugin.json and .claude-plugin/marketplace.json.
 */
function checkManifests(repoRoot) {
  const errors = [];
  const pluginPath = path.join(repoRoot, '.claude-plugin', 'plugin.json');
  const marketplacePath = path.join(repoRoot, '.claude-plugin', 'marketplace.json');

  let plugin = null;
  let marketplace = null;

  if (!fs.existsSync(pluginPath)) {
    errors.push('.claude-plugin/plugin.json: file not found');
  } else {
    try {
      plugin = JSON.parse(fs.readFileSync(pluginPath, 'utf8'));
      if (!plugin || typeof plugin !== 'object' || Array.isArray(plugin)) {
        errors.push('.claude-plugin/plugin.json: top-level JSON value must be an object');
        plugin = null;
      }
    } catch (err) {
      errors.push(`.claude-plugin/plugin.json: invalid JSON (${err.message})`);
    }
  }

  if (!fs.existsSync(marketplacePath)) {
    errors.push('.claude-plugin/marketplace.json: file not found');
  } else {
    try {
      marketplace = JSON.parse(fs.readFileSync(marketplacePath, 'utf8'));
      if (!marketplace || typeof marketplace !== 'object' || Array.isArray(marketplace)) {
        errors.push('.claude-plugin/marketplace.json: top-level JSON value must be an object');
        marketplace = null;
      }
    } catch (err) {
      errors.push(`.claude-plugin/marketplace.json: invalid JSON (${err.message})`);
    }
  }

  if (plugin) {
    if (typeof plugin.name !== 'string' || !plugin.name.trim()) {
      errors.push('.claude-plugin/plugin.json: missing non-empty "name" field');
    }
    if (typeof plugin.version !== 'string' || !plugin.version.trim()) {
      errors.push('.claude-plugin/plugin.json: missing non-empty "version" field');
    }
  }

  let matchedPlugin = null;
  if (marketplace) {
    if (!Array.isArray(marketplace.plugins) || marketplace.plugins.length === 0) {
      errors.push('.claude-plugin/marketplace.json: "plugins" must be a non-empty array');
    } else {
      const targetName = plugin && typeof plugin.name === 'string' ? plugin.name : null;
      if (targetName) {
        matchedPlugin = marketplace.plugins.find((p) => p && p.name === targetName) || null;
        if (!matchedPlugin) {
          errors.push(
            `.claude-plugin/marketplace.json: no plugin entry found with name "${targetName}"`
          );
        }
      } else {
        matchedPlugin = marketplace.plugins[0];
      }

      for (let idx = 0; idx < marketplace.plugins.length; idx++) {
        const entry = marketplace.plugins[idx];
        const label = `.claude-plugin/marketplace.json plugins[${idx}]${
          entry && entry.name ? ` (${entry.name})` : ''
        }`;
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          errors.push(`${label}: entry must be an object`);
          continue;
        }
        if (entry.source !== './') {
          errors.push(
            `${label}: "source" must be "./" (found ${JSON.stringify(entry.source)})`
          );
        }
        if (typeof entry.version !== 'string' || !entry.version.trim()) {
          errors.push(`${label}: missing non-empty "version" field`);
        } else if (
          plugin &&
          typeof plugin.version === 'string' &&
          plugin.version.trim() &&
          entry.version !== plugin.version
        ) {
          errors.push(
            `${label}: version "${entry.version}" does not match .claude-plugin/plugin.json version "${plugin.version}"`
          );
        }
      }
    }

    // Also validate optional top-level or metadata.version if present
    if (
      typeof marketplace.version === 'string' &&
      plugin &&
      typeof plugin.version === 'string' &&
      marketplace.version !== plugin.version
    ) {
      errors.push(
        `.claude-plugin/marketplace.json: top-level version "${marketplace.version}" does not match .claude-plugin/plugin.json version "${plugin.version}"`
      );
    }
    if (
      marketplace.metadata &&
      typeof marketplace.metadata.version === 'string' &&
      plugin &&
      typeof plugin.version === 'string' &&
      marketplace.metadata.version !== plugin.version
    ) {
      errors.push(
        `.claude-plugin/marketplace.json: metadata.version "${marketplace.metadata.version}" does not match .claude-plugin/plugin.json version "${plugin.version}"`
      );
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    summary:
      errors.length === 0 && plugin && matchedPlugin
        ? `v${plugin.version} (source: "${matchedPlugin.source}")`
        : null,
  };
}

/**
 * List actual agent names from agents/*.md and skill names from skills/<name>/.
 */
function listRepoComponents(repoRoot) {
  const agentsDir = path.join(repoRoot, 'agents');
  const skillsDir = path.join(repoRoot, 'skills');

  const agents = fs.existsSync(agentsDir)
    ? fs
        .readdirSync(agentsDir, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.md'))
        .map((e) => e.name.slice(0, -3))
        .sort()
    : null;

  const skills = fs.existsSync(skillsDir)
    ? fs
        .readdirSync(skillsDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => e.name)
        .sort()
    : null;

  return { agents, skills };
}

/**
 * 2. Check YAML frontmatter for every agents/*.md and skills/<name>/SKILL.md.
 */
function checkComponentFrontmatter(repoRoot) {
  const errors = [];
  const { agents, skills } = listRepoComponents(repoRoot);

  if (agents === null) {
    errors.push('agents/: directory not found');
  } else if (agents.length === 0) {
    errors.push('agents/: no agent .md files found');
  } else {
    for (const agentName of agents) {
      const rel = `agents/${agentName}.md`;
      const content = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      const fm = parseFrontmatter(content);
      if (!fm.ok) {
        errors.push(`${rel}: ${fm.error}`);
        continue;
      }
      if (typeof fm.data.name !== 'string' || !fm.data.name.trim()) {
        errors.push(`${rel}: frontmatter missing non-empty "name"`);
      } else if (fm.data.name !== agentName) {
        errors.push(
          `${rel}: frontmatter name "${fm.data.name}" does not match filename "${agentName}"`
        );
      }
      if (typeof fm.data.description !== 'string' || !fm.data.description.trim()) {
        errors.push(`${rel}: frontmatter missing non-empty "description"`);
      }
    }
  }

  if (skills === null) {
    errors.push('skills/: directory not found');
  } else if (skills.length === 0) {
    errors.push('skills/: no skill directories found');
  } else {
    for (const skillName of skills) {
      const rel = `skills/${skillName}/SKILL.md`;
      const fullPath = path.join(repoRoot, rel);
      if (!fs.existsSync(fullPath)) {
        errors.push(`${rel}: file not found`);
        continue;
      }
      const content = fs.readFileSync(fullPath, 'utf8');
      const fm = parseFrontmatter(content);
      if (!fm.ok) {
        errors.push(`${rel}: ${fm.error}`);
        continue;
      }
      if (typeof fm.data.name !== 'string' || !fm.data.name.trim()) {
        errors.push(`${rel}: frontmatter missing non-empty "name"`);
      } else if (fm.data.name !== skillName) {
        errors.push(
          `${rel}: frontmatter name "${fm.data.name}" does not match directory "${skillName}"`
        );
      }
      if (typeof fm.data.description !== 'string' || !fm.data.description.trim()) {
        errors.push(`${rel}: frontmatter missing non-empty "description"`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    summary:
      errors.length === 0 ? `${agents.length} agents, ${skills.length} skills` : null,
  };
}

/**
 * 3. Check evals/<case>/ prompt.md, graders/*.md, and evals/README.md table parity.
 */
function checkEvals(repoRoot) {
  const errors = [];
  const evalsDir = path.join(repoRoot, 'evals');
  if (!fs.existsSync(evalsDir)) {
    return { ok: false, errors: ['evals/: directory not found'], summary: null };
  }

  const caseDirs = fs
    .readdirSync(evalsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !IGNORED_EVAL_DIRS.has(e.name))
    .map((e) => e.name)
    .sort();

  let totalGraders = 0;

  for (const caseName of caseDirs) {
    const promptRel = `evals/${caseName}/prompt.md`;
    const promptPath = path.join(repoRoot, promptRel);
    if (!fs.existsSync(promptPath)) {
      errors.push(`${promptRel}: file not found`);
    } else {
      const fm = parseFrontmatter(fs.readFileSync(promptPath, 'utf8'));
      if (!fm.ok) {
        errors.push(`${promptRel}: ${fm.error}`);
      } else {
        const mt = fm.data.max_turns;
        if (typeof mt !== 'string' || !/^\d+$/.test(mt) || Number(mt) <= 0) {
          errors.push(
            `${promptRel}: frontmatter "max_turns" must be a positive integer (found ${JSON.stringify(mt)})`
          );
        }
        const tools = fm.data.allowed_tools;
        if (!Array.isArray(tools) || tools.length === 0 || tools.some((t) => !String(t).trim())) {
          errors.push(
            `${promptRel}: frontmatter "allowed_tools" must be a non-empty list`
          );
        }
      }
    }

    const gradersRel = `evals/${caseName}/graders`;
    const gradersPath = path.join(repoRoot, gradersRel);
    if (!fs.existsSync(gradersPath) || !fs.statSync(gradersPath).isDirectory()) {
      errors.push(`${gradersRel}/: directory not found`);
    } else {
      const graderFiles = fs
        .readdirSync(gradersPath, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.md'))
        .map((e) => e.name)
        .sort();
      if (graderFiles.length === 0) {
        errors.push(`${gradersRel}/: no grader .md files found`);
      }
      for (const gf of graderFiles) {
        totalGraders++;
        const gfRel = `${gradersRel}/${gf}`;
        const fm = parseFrontmatter(fs.readFileSync(path.join(gradersPath, gf), 'utf8'));
        if (!fm.ok) {
          errors.push(`${gfRel}: ${fm.error}`);
          continue;
        }
        const type = fm.data.type;
        if (typeof type !== 'string' || !type.trim()) {
          errors.push(`${gfRel}: frontmatter missing non-empty "type"`);
          continue;
        }
        if (type === 'llm') {
          const w = fm.data.weight;
          if (typeof w !== 'string' || !/^\d+(?:\.\d+)?$/.test(w) || Number(w) <= 0) {
            errors.push(
              `${gfRel}: llm grader frontmatter "weight" must be a positive number (found ${JSON.stringify(w)})`
            );
          }
        }
      }
    }
  }

  // Check evals/README.md table rows match evals/*/ directories
  const evalReadmeRel = 'evals/README.md';
  const evalReadmePath = path.join(repoRoot, evalReadmeRel);
  if (!fs.existsSync(evalReadmePath)) {
    errors.push(`${evalReadmeRel}: file not found`);
  } else {
    const content = fs.readFileSync(evalReadmePath, 'utf8').replace(/\r\n/g, '\n');
    const lines = content.split('\n');
    let inFence = false;
    const readmeCases = [];
    const seen = new Set();

    for (const line of lines) {
      if (/^```/.test(line.trim())) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const m = line.match(/^\|\s*`([^`]+)`\s*\|/);
      if (m) {
        const name = m[1].trim();
        if (seen.has(name)) {
          errors.push(`${evalReadmeRel}: duplicate table row for eval "${name}"`);
        }
        seen.add(name);
        readmeCases.push(name);
      }
    }

    const dirSet = new Set(caseDirs);
    for (const c of caseDirs) {
      if (!seen.has(c)) {
        errors.push(`${evalReadmeRel}: missing table row for eval case "${c}"`);
      }
    }
    for (const c of readmeCases) {
      if (!dirSet.has(c)) {
        errors.push(`${evalReadmeRel}: stale table row "${c}" has no matching evals/${c}/ directory`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    summary:
      errors.length === 0 ? `${caseDirs.length} cases, ${totalGraders} graders` : null,
  };
}

/**
 * Extract a markdown section's lines from a heading regex until the next heading of same/higher level.
 */
function extractSection(lines, headingRe, headingLevel) {
  let startIdx = -1;
  let match = null;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(headingRe);
    if (m) {
      startIdx = i;
      match = m;
      break;
    }
  }
  if (startIdx === -1) return null;

  const stopHeadingRe = new RegExp(`^#{1,${headingLevel}}\\s`);
  let endIdx = lines.length;
  let inFence = false;
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^```/.test(lines[i].trim())) {
      inFence = !inFence;
      continue;
    }
    if (!inFence && stopHeadingRe.test(lines[i])) {
      endIdx = i;
      break;
    }
  }
  return {
    headingLine: lines[startIdx],
    match,
    lines: lines.slice(startIdx + 1, endIdx),
  };
}

/**
 * Extract backtick-quoted first-column entries from a markdown table inside a section.
 */
function extractFirstColumnBackticks(sectionLines) {
  const entries = [];
  let inFence = false;
  for (const line of sectionLines) {
    if (/^```/.test(line.trim())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = line.match(/^\|\s*`([^`]+)`\s*\|/);
    if (m) {
      entries.push(m[1].trim());
    }
  }
  return entries;
}

/**
 * Extract direct children of `agents/` and `skills/` from README's Directory Structure code block.
 */
function extractDirectoryTreeComponents(sectionLines) {
  let inFence = false;
  let currentTopDir = null;
  const agents = [];
  const skills = [];
  let foundFence = false;

  for (const line of sectionLines) {
    if (/^```/.test(line.trim())) {
      if (!inFence) {
        inFence = true;
        foundFence = true;
        continue;
      } else {
        break; // only inspect the main repository directory tree (first code block)
      }
    }
    if (!inFence) continue;

    // Top-level entry under repo root: ├── agents/ or └── README.md
    const topMatch = line.match(/^(?:├──|└──)\s+([A-Za-z0-9_.-]+)(\/?)/);
    if (topMatch) {
      currentTopDir = topMatch[2] === '/' ? topMatch[1] : null;
      continue;
    }

    // Direct child of a top-level dir: "│   ├── foo.md" or "    └── bar/"
    if (currentTopDir === 'agents' || currentTopDir === 'skills') {
      const childMatch = line.match(/^(?:│ {3}| {4})(?:├──|└──)\s+([A-Za-z0-9_.-]+)(\/?)/);
      if (childMatch) {
        const entryName = childMatch[1];
        const isDir = childMatch[2] === '/';
        if (currentTopDir === 'agents' && !isDir && entryName.endsWith('.md')) {
          agents.push(entryName.slice(0, -3));
        } else if (currentTopDir === 'skills' && isDir) {
          skills.push(entryName);
        }
      }
    }
  }

  return { foundFence, agents, skills };
}

/**
 * 4. Check README.md lists every agent and skill in both tables and Directory Structure tree.
 */
function checkReadmeRoster(repoRoot) {
  const errors = [];
  const readmePath = path.join(repoRoot, 'README.md');
  if (!fs.existsSync(readmePath)) {
    return { ok: false, errors: ['README.md: file not found'], summary: null };
  }

  const { agents, skills } = listRepoComponents(repoRoot);
  if (agents === null || skills === null) {
    return {
      ok: false,
      errors: ['README.md: cannot verify component roster without agents/ and skills/ directories'],
      summary: null,
    };
  }

  const lines = fs.readFileSync(readmePath, 'utf8').replace(/\r\n/g, '\n').split('\n');

  // Agents table
  const agentsSection = extractSection(lines, /^###\s+Agents(?:\s*\((\d+)\))?(?:\s|$)/, 3);
  if (!agentsSection) {
    errors.push('README.md: missing "### Agents" section');
  } else {
    if (agentsSection.match[1] !== undefined && Number(agentsSection.match[1]) !== agents.length) {
      errors.push(
        `README.md: "### Agents (${agentsSection.match[1]})" count does not match ${agents.length} agent(s) in agents/`
      );
    }
    const tableAgents = extractFirstColumnBackticks(agentsSection.lines);
    const tableSet = new Set();
    for (const a of tableAgents) {
      if (tableSet.has(a)) {
        errors.push(`README.md: Agents table has duplicate row for "${a}"`);
      }
      tableSet.add(a);
    }
    const actualSet = new Set(agents);
    for (const a of agents) {
      if (!tableSet.has(a)) {
        errors.push(`README.md: Agents table is missing agent "${a}"`);
      }
    }
    for (const a of tableSet) {
      if (!actualSet.has(a)) {
        errors.push(`README.md: Agents table lists unknown agent "${a}" (no agents/${a}.md)`);
      }
    }
  }

  // Skills table
  const skillsSection = extractSection(lines, /^###\s+Skills(?:\s*\((\d+)\))?(?:\s|$)/, 3);
  if (!skillsSection) {
    errors.push('README.md: missing "### Skills" section');
  } else {
    if (skillsSection.match[1] !== undefined && Number(skillsSection.match[1]) !== skills.length) {
      errors.push(
        `README.md: "### Skills (${skillsSection.match[1]})" count does not match ${skills.length} skill(s) in skills/`
      );
    }
    const tableSkills = extractFirstColumnBackticks(skillsSection.lines);
    const tableSet = new Set();
    for (const s of tableSkills) {
      if (tableSet.has(s)) {
        errors.push(`README.md: Skills table has duplicate row for "${s}"`);
      }
      tableSet.add(s);
    }
    const actualSet = new Set(skills);
    for (const s of skills) {
      if (!tableSet.has(s)) {
        errors.push(`README.md: Skills table is missing skill "${s}"`);
      }
    }
    for (const s of tableSet) {
      if (!actualSet.has(s)) {
        errors.push(`README.md: Skills table lists unknown skill "${s}" (no skills/${s}/)`);
      }
    }
  }

  // Directory Structure tree
  const treeSection = extractSection(lines, /^##\s+Directory Structure\s*$/, 2);
  if (!treeSection) {
    errors.push('README.md: missing "## Directory Structure" section');
  } else {
    const tree = extractDirectoryTreeComponents(treeSection.lines);
    if (!tree.foundFence) {
      errors.push('README.md: "## Directory Structure" has no fenced tree code block');
    } else {
      const treeAgentSet = new Set(tree.agents);
      const actualAgentSet = new Set(agents);
      for (const a of agents) {
        if (!treeAgentSet.has(a)) {
          errors.push(`README.md: Directory Structure tree is missing "agents/${a}.md"`);
        }
      }
      for (const a of tree.agents) {
        if (!actualAgentSet.has(a)) {
          errors.push(`README.md: Directory Structure tree lists unknown "agents/${a}.md"`);
        }
      }

      const treeSkillSet = new Set(tree.skills);
      const actualSkillSet = new Set(skills);
      for (const s of skills) {
        if (!treeSkillSet.has(s)) {
          errors.push(`README.md: Directory Structure tree is missing "skills/${s}/"`);
        }
      }
      for (const s of tree.skills) {
        if (!actualSkillSet.has(s)) {
          errors.push(`README.md: Directory Structure tree lists unknown "skills/${s}/"`);
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    summary:
      errors.length === 0
        ? `${agents.length} agents, ${skills.length} skills (tables + directory tree)`
        : null,
  };
}

/**
 * Extract the verbatim Severity Scale block (bullets + trailing rules paragraphs)
 * from a target markdown file.
 */
function extractSeverityScaleBlock(content, headingRe, stopRe) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  let headingIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (headingRe.test(lines[i])) {
      headingIdx = i;
      break;
    }
  }
  if (headingIdx === -1) {
    return { ok: false, error: 'section heading not found' };
  }

  let endIdx = lines.length;
  for (let i = headingIdx + 1; i < lines.length; i++) {
    if (stopRe.test(lines[i])) {
      endIdx = i;
      break;
    }
  }

  let startIdx = -1;
  for (let i = headingIdx + 1; i < endIdx; i++) {
    if (/^- /.test(lines[i])) {
      startIdx = i;
      break;
    }
  }
  if (startIdx === -1) {
    return { ok: false, error: 'no severity bullet list found under section heading' };
  }

  const blockLines = lines.slice(startIdx, endIdx);
  while (blockLines.length > 0 && blockLines[blockLines.length - 1].trim() === '') {
    blockLines.pop();
  }

  return {
    ok: true,
    startLine: startIdx + 1,
    endLine: startIdx + blockLines.length,
    lines: blockLines,
    text: blockLines.join('\n'),
  };
}

/**
 * 5. Check verbatim Severity Scale matches across pr-description, code-reviewer, and finding-triage.
 */
function checkSeverityScale(repoRoot) {
  const errors = [];
  const extracted = [];

  for (const target of SEVERITY_SCALE_TARGETS) {
    const fullPath = path.join(repoRoot, target.file);
    if (!fs.existsSync(fullPath)) {
      errors.push(`${target.file}: file not found`);
      continue;
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    const res = extractSeverityScaleBlock(content, target.headingRe, target.stopRe);
    if (!res.ok) {
      errors.push(`${target.file}: Severity Scale extraction failed (${res.error})`);
      continue;
    }
    extracted.push({ file: target.file, ...res });
  }

  if (extracted.length === SEVERITY_SCALE_TARGETS.length) {
    const canonical = extracted[0];
    for (let i = 1; i < extracted.length; i++) {
      const other = extracted[i];
      if (other.text !== canonical.text) {
        const diff = diffLines(canonical.lines, other.lines).join('\n');
        errors.push(
          `Severity Scale mismatch between ${canonical.file}:${canonical.startLine}-${canonical.endLine} (-) and ${other.file}:${other.startLine}-${other.endLine} (+):\n${diff}`
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    summary:
      errors.length === 0
        ? `exact match across ${SEVERITY_SCALE_TARGETS.length} files`
        : null,
  };
}

/**
 * Run all 5 repository consistency checks against repoRoot.
 */
function checkRepo(repoRoot) {
  const checks = [
    { name: 'manifests', ...checkManifests(repoRoot) },
    { name: 'components', ...checkComponentFrontmatter(repoRoot) },
    { name: 'evals', ...checkEvals(repoRoot) },
    { name: 'readme', ...checkReadmeRoster(repoRoot) },
    { name: 'severity-scale', ...checkSeverityScale(repoRoot) },
  ];

  const errors = [];
  for (const c of checks) {
    for (const err of c.errors) {
      errors.push({ check: c.name, message: err });
    }
  }

  return {
    ok: errors.length === 0,
    checks,
    errors,
  };
}

function printHelp() {
  console.log(`Usage:
  node scripts/check-repo.js [--repo <dir>] [--json] [--help]

Checks:
  1. manifests      .claude-plugin/plugin.json & marketplace.json JSON, version sync, source "./"
  2. components     YAML frontmatter (name, description) & name-path parity for agents & skills
  3. evals          prompt.md & graders/*.md frontmatter + evals/README.md table parity
  4. readme         README.md Agents/Skills tables, counts, and Directory Structure tree parity
  5. severity-scale Verbatim Severity Scale block across pr-description, code-reviewer, finding-triage
`);
}

function main(argv) {
  let repoRoot = path.resolve(__dirname, '..');
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      printHelp();
      return 0;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--repo') {
      if (i + 1 >= argv.length) {
        console.error('Error: --repo requires a directory path');
        return 2;
      }
      repoRoot = path.resolve(argv[++i]);
    } else {
      console.error(`Error: unknown argument ${arg}`);
      return 2;
    }
  }

  if (!fs.existsSync(repoRoot) || !fs.statSync(repoRoot).isDirectory()) {
    console.error(`Error: repository directory not found: ${repoRoot}`);
    return 2;
  }

  const res = checkRepo(repoRoot);

  if (json) {
    console.log(JSON.stringify(res, null, 2));
  } else if (res.ok) {
    console.log(`OK: repo consistency checks passed (${res.checks.length}/${res.checks.length})`);
    for (const c of res.checks) {
      console.log(`  - ${c.name}: ${c.summary}`);
    }
  } else {
    const failedChecks = res.checks.filter((c) => !c.ok).length;
    console.error(
      `FAIL: repo consistency check found ${res.errors.length} error(s) across ${failedChecks}/${res.checks.length} check(s):`
    );
    for (const err of res.errors) {
      const indented = err.message.split('\n').join('\n    ');
      console.error(`  [${err.check}] ${indented}`);
    }
  }

  return res.ok ? 0 : 1;
}

if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}

module.exports = {
  SEVERITY_SCALE_TARGETS,
  IGNORED_EVAL_DIRS,
  parseFrontmatter,
  diffLines,
  checkManifests,
  checkComponentFrontmatter,
  checkEvals,
  checkReadmeRoster,
  checkSeverityScale,
  checkRepo,
  main,
};
