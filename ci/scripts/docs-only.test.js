'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const {
  isHarnessFile,
  isAgentOrSkillPrompt,
  isNonCodeFile,
  isDocsOnlyFile,
  parseRawDiff,
  isDocsOnlyEntry,
  MD_AS_CODE_CONFIG_RE,
  findMdAsCodeConfigs,
  isDocsOnlyDiff,
} = require('./docs-only');

test('harness files: instruction files, agent folders and lint configs, at any depth and in any case', () => {
  for (const f of [
    'AGENTS.md', 'packages/api/AGENTS.md', '.agents/rules/testing.md', 'packages/api/.agents/rules/testing.md', '.claude/settings.json',
    'packages/api/.claude/rules/testing.md', 'packages/api/.cursor/rules/style.mdc', '.clinerules/project.md', '.github/copilot-instructions.md',
    '.GitHub/Copilot-Instructions.md', 'REVIEW.md', 'claude.md', 'docs/Agents.MD', 'AGENT.md', 'CONVENTIONS.md',
    'eslint.config.mjs', 'ruff.toml', '.golangci.toml', 'tslint.json', 'rustfmt.toml', '.swiftlint.yml', '.pre-commit-config.yaml', '.clang-tidy',
  ]) assert.equal(isHarnessFile(f), true, f);
  for (const f of ['src/index.js', 'docs/agents-guide.md', 'README.md']) assert.equal(isHarnessFile(f), false, f);
});

test('docs-only leaves out code, harness files, and agent/skill prompts', () => {
  // Plain docs/content/media files qualify
  for (const f of [
    'README.md',
    'docs/guide.md',
    'docs/notes.txt',
    'docs/diagram.png',
    'docs/agents/overview.md',
    'LICENSE',
    'LICENSE-MIT',
    'LICENSE-APACHE-2.0',
    'NOTICE',
    'AUTHORS',
    'CHANGELOG',
    'docs/Skills-overview.md',
    'license.md',
    'License-MIT.txt',
  ]) {
    assert.equal(isDocsOnlyFile(f), true, `Expected docs-only file: ${f}`);
  }

  // Non-code, but never docs-only for gate scoping: MDX (JSX), SVG
  // (script), and CODEOWNERS (who must approve)
  for (const f of [
    'docs/a.mdx',
    'public/a.svg',
    'CODEOWNERS',
    '.github/CODEOWNERS',
    'docs/CODEOWNERS',
  ]) {
    assert.equal(isNonCodeFile(f), true, `Expected non-code file: ${f}`);
    assert.equal(isDocsOnlyFile(f), false, `Expected non-docs-only file: ${f}`);
  }

  // Dependency manifests named .txt are code
  for (const f of [
    'requirements/base.txt',
    'requirements/dev/test.txt',
    'dev-requirements.txt',
    'test_requirements.txt',
    'base-constraints.txt',
    'runtime.txt',
    'packages.txt',
    'apt.txt',
    'bindep.txt',
  ]) {
    assert.equal(isNonCodeFile(f), false, `Expected dependency file to be code: ${f}`);
    assert.equal(isDocsOnlyFile(f), false, `Expected non-docs-only file: ${f}`);
  }

  // Code, scripts, HTML, build/CI/dependency files are excluded
  for (const f of [
    'src/index.js',
    'scripts/check.sh',
    'docs/agentic-loop.html',
    'requirements.txt',
    'requirements-dev.txt',
    'constraints.txt',
    'CMakeLists.txt',
    '.github/workflows/ci.yml',
    'LICENSE-check.js',
  ]) {
    assert.equal(isDocsOnlyFile(f), false, `Expected non-docs-only file: ${f}`);
  }

  // Harness & instruction files at any depth are excluded
  for (const f of [
    'AGENTS.md',
    'packages/api/AGENTS.md',
    'CLAUDE.md',
    'CLAUDE.local.md',
    'GEMINI.md',
    '.agents/rules/testing.md',
    '.claude/rules/style.md',
    '.github/copilot-instructions.md',
    '.github/instructions/api.md',
    '.cursorrules',
    '.markdownlint.json',
  ]) {
    assert.equal(isDocsOnlyFile(f), false, `Expected harness file excluded from docs-only: ${f}`);
  }

  // Agent/skill/command prompts and plugin definitions are excluded
  for (const f of [
    'agents/code-reviewer.md',
    'skills/commit-push-pr/release-mode.md',
    'skills/pr-description/SKILL.md',
    'commands/deploy.md',
    '.claude-plugin/plugin.json',
    'plugins/foo/agents/reviewer.md',
    'custom/nested/SKILL.md',
    '.github/prompts/review.prompt.md',
    // fail closed: eval prompts and graders, other tools' rule dirs,
    // prompt-file suffixes, nested definition dirs, SKILL.md in any case
    'evals/ship-mode/prompt.md',
    'evals/ship-mode/graders/criteria.md',
    '.windsurf/rules/style.md',
    '.kiro/steering/product.md',
    '.roo/rules/api.md',
    '.continue/rules/review.md',
    '.junie/guidelines.md',
    '.github/chatmodes/plan.chatmode.md',
    'notes/review.prompt.md',
    'notes/plan.chatmode.md',
    'notes/api.instructions.md',
    'packages/x/agents/reviewer.md',
    'packages/x/prompts/system.md',
    'skills/demo/skill.md',
    'custom/SKILL.MD',
  ]) {
    assert.equal(isAgentOrSkillPrompt(f), true, `Expected agent/skill prompt: ${f}`);
    assert.equal(isDocsOnlyFile(f), false, `Expected prompt excluded from docs-only: ${f}`);
  }
});

test('isDocsOnlyFile: fails closed on dependency .txt names, instruction-file case and name variants, and prompt files', () => {
  // Any .txt with requirements or constraints in its name is a dependency
  // file, and CMakeLists.txt matches in any case
  for (const f of [
    'requirements2.txt',
    'requirements3.11.txt',
    'requirementsdev.txt',
    'devrequirements.txt',
    'constraints2.txt',
    'CMakeLists.TXT',
    'sub/cmakelists.txt',
  ]) {
    assert.equal(isNonCodeFile(f), false, `Expected dependency/build file to be code: ${f}`);
    assert.equal(isDocsOnlyFile(f), false, `Expected non-docs-only file: ${f}`);
  }

  // Instruction files in any case, and other harnesses' instruction files
  for (const f of [
    'claude.md',
    'agents.md',
    'AGENTS.MD',
    'CLAUDE.MD',
    'sub/claude.local.md',
    'AGENT.md',
    'WARP.md',
    'CRUSH.md',
    'QWEN.md',
    'CONVENTIONS.md',
    'pkg/Agents.md',
  ]) {
    assert.equal(isHarnessFile(f), true, `Expected harness file: ${f}`);
    assert.equal(isDocsOnlyFile(f), false, `Expected harness file excluded from docs-only: ${f}`);
  }

  // Singular agent/prompt folders, output styles, prompt-named markdown and
  // text, and text files under a source folder
  for (const f of [
    'src/agent/instructions.md',
    'src/prompt/review.md',
    'src/lib/system-prompt.md',
    'notes/Prompts.md',
    'output-styles/terse.md',
    'src/llm/system_prompt.txt',
    'notes/Prompt-v2.TXT',
    'src/templates/greeting.txt',
    'packages/api/lib/welcome.txt',
    'app/messages.txt',
  ]) {
    assert.equal(isAgentOrSkillPrompt(f), true, `Expected agent/skill prompt: ${f}`);
    assert.equal(isDocsOnlyFile(f), false, `Expected prompt excluded from docs-only: ${f}`);
  }

  // Plain docs stay docs-only
  for (const f of [
    'README.md',
    'docs/guide.md',
    'docs/agent/overview.md',
    'notes.txt',
    'docs/release-notes.txt',
    'src/README.md',
  ]) {
    assert.equal(isDocsOnlyFile(f), true, `Expected docs-only file: ${f}`);
  }
});

test('parseRawDiff and isDocsOnlyEntry: read modes and keep symlinks and gitlinks out of docs-only', () => {
  const z = '\0';
  const raw =
    ':100644 100644 aaaaaaa bbbbbbb M' + z + 'README.md' + z +
    ':000000 120000 0000000 ccccccc A' + z + 'docs/link.md' + z +
    ':000000 160000 0000000 ddddddd A' + z + 'docs/sub.md' + z +
    ':100644 000000 eeeeeee 0000000 D' + z + 'docs/old.md' + z;
  const entries = parseRawDiff(raw);
  assert.deepEqual(entries, [
    { path: 'README.md', srcMode: '100644', dstMode: '100644' },
    { path: 'docs/link.md', srcMode: '000000', dstMode: '120000' },
    { path: 'docs/sub.md', srcMode: '000000', dstMode: '160000' },
    { path: 'docs/old.md', srcMode: '100644', dstMode: '000000' },
  ]);
  assert.deepEqual(
    entries.map(isDocsOnlyEntry),
    [true, false, false, true]
  );
  assert.deepEqual(parseRawDiff(''), []);
});

test('MD_AS_CODE_CONFIG_RE: matches Docusaurus, VitePress and VuePress configs at any depth, by full path', () => {
  for (const p of [
    'docusaurus.config.ts',
    'website/docusaurus.config.js',
    '.vitepress/config.mts',
    'docs/.vitepress/config.ts',
    'docs/.vitepress/config/index.ts',
    'docs/.vuepress/config.js',
    '.vuepress/config.yml',
    '.vuepress/config.toml',
    'Docs/.VitePress/Config.TS',
  ]) {
    assert.ok(MD_AS_CODE_CONFIG_RE.test(p), `${p} should run .md as code`);
  }
  for (const p of [
    'config.ts',
    'docs/vitepress/config.ts',
    '.vitepress/theme/index.ts',
    'my.docusaurus.config.js',
    'docs/config.toml',
  ]) {
    assert.ok(!MD_AS_CODE_CONFIG_RE.test(p), `${p} should not match`);
  }
});

test('isDocsOnlyDiff reads a real diff: harness and prompt edits, links, submodules and sites that compile .md are not docs only', (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-only-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), text);
  };
  const docsOnly = () => {
    git('add', '-A');
    git('commit', '-q', '-m', 'change');
    return isDocsOnlyDiff(parseRawDiff(git('diff', '--raw', '--no-renames', '-z', 'main...HEAD')), findMdAsCodeConfigs(repo, 'HEAD').length > 0);
  };
  const branch = (name) => git('checkout', '-q', '-b', name, 'main');
  git('init', '-q', '-b', 'main');
  for (const f of ['README.md', 'docs/guide.md', 'docs/notes.txt', 'AGENTS.md', 'skills/demo/SKILL.md']) write(f, 'one\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  assert.equal(isDocsOnlyDiff([], false), false, 'an empty diff is not docs only');

  branch('docs');
  write('README.md', 'two\n');
  write('docs/guide.md', 'two\n');
  assert.equal(docsOnly(), true);

  branch('harness');
  write('AGENTS.md', 'two\n');
  assert.equal(docsOnly(), false);
  branch('moved-harness');
  git('mv', 'AGENTS.md', 'docs/moved.md');
  assert.equal(docsOnly(), false, 'moving an instruction file away changes it');
  branch('prompt');
  write('skills/demo/SKILL.md', 'two\n');
  assert.equal(docsOnly(), false);

  branch('link');
  fs.symlinkSync('../AGENTS.md', path.join(repo, 'docs/rules.md'));
  assert.equal(docsOnly(), false, "a link's target is outside the diff");
  branch('submodule');
  git('update-index', '--add', '--cacheinfo', `160000,${git('rev-parse', 'HEAD').trim()},docs/vendored.md`);
  git('commit', '-q', '-m', 'change');
  assert.equal(isDocsOnlyDiff(parseRawDiff(git('diff', '--raw', '--no-renames', '-z', 'main...HEAD')), false), false);

  for (const config of ['website/docusaurus.config.js', 'docs/.vuepress/config.js']) {
    git('checkout', '-q', '-f', 'main');
    write(config, 'module.exports = {};\n');
    git('add', config);
    git('commit', '-q', '-m', 'chore: docs site');
    assert.deepEqual(findMdAsCodeConfigs(repo, 'HEAD'), [config]);
    branch(`md-${path.basename(config)}`);
    write('docs/guide.md', 'three\n');
    assert.equal(docsOnly(), false, `${config} compiles .md`);
    branch(`txt-${path.basename(config)}`);
    write('docs/notes.txt', 'three\n');
    assert.equal(docsOnly(), true, 'a .txt file is still docs');
    git('checkout', '-q', 'main');
    git('rm', '-q', config);
    git('commit', '-q', '-m', 'chore: drop the site');
  }
});
