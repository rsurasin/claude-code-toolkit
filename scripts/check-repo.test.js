'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  parseFrontmatter,
  diffLines,
  checkManifests,
  checkComponentFrontmatter,
  checkEvals,
  checkReadmeRoster,
  checkSeverityScale,
  checkRepo,
  main,
} = require('./check-repo');

const REPO_ROOT = path.resolve(__dirname, '..');

const SAMPLE_SEVERITY_SCALE = [
  '- **CRITICAL** — exploitable security vulnerability or data loss.',
  '- **HIGH** — a reachable path produces a wrong result.',
  '- **MEDIUM** — wrong behavior under specific but plausible conditions.',
  '- **LOW** — hardening, simplification, reuse, or naming.',
  '',
  'Style alone is not a finding, unless a project rule requires it; then it is LOW.',
  '',
  'A one-line fix for a real race is still HIGH.',
].join('\n');

/**
 * Create a minimal, fully valid synthetic plugin repository in a temp dir.
 */
function createValidFixtureRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-repo-fixture-'));

  const write = (rel, content) => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  };

  write(
    '.claude-plugin/plugin.json',
    JSON.stringify(
      {
        name: 'demo-toolkit',
        description: 'Demo plugin',
        version: '1.2.3',
      },
      null,
      2
    )
  );
  write(
    '.claude-plugin/marketplace.json',
    JSON.stringify(
      {
        name: 'demo-marketplace',
        plugins: [
          {
            name: 'demo-toolkit',
            source: './',
            version: '1.2.3',
          },
        ],
      },
      null,
      2
    )
  );

  write(
    'agents/code-reviewer.md',
    `---\nname: code-reviewer\ndescription: >\n  Reviews diffs.\nmodel: opus\ntools:\n  - Read\n  - Bash\n---\n\n# Code Reviewer\n\n## Severity and Tags\n\nCode-reviewer intro paragraph (differs from other files).\n\n${SAMPLE_SEVERITY_SCALE}\n\nEvery finding is also tagged:\n\n- **introduced**\n`
  );
  write(
    'agents/finding-triage.md',
    `---\nname: finding-triage\ndescription: Triages findings.\n---\n\n# Finding Triage\n\n## Severity Scale\n\nFinding-triage intro paragraph (also differs).\n\n${SAMPLE_SEVERITY_SCALE}\n\n## Process\n\n1. Assign severities.\n`
  );

  write(
    'skills/pr-description/SKILL.md',
    `---\nname: pr-description\ndescription: Generates PR descriptions.\n---\n\n# PR Description\n\n### Severity Scale\n\nPR-description canonical intro paragraph.\n\n${SAMPLE_SEVERITY_SCALE}\n\n### Rules of evidence\n\nEvidence rules.\n`
  );
  write(
    'skills/commit-message/SKILL.md',
    `---\nname: commit-message\ndescription: Generates conventional commit messages.\n---\n\n# Commit Message\n`
  );

  write(
    'evals/sample-case/prompt.md',
    `---\nmax_turns: 25\nallowed_tools: [Read, Bash, Write, Edit]\n---\nRun the check.\n`
  );
  write(
    'evals/sample-case/graders/criteria.md',
    `---\ntype: llm\nweight: 1\nfocus: last_message\n---\nPASS if valid.\n`
  );
  write(
    'evals/sample-case/graders/used-bash.md',
    `---\ntype: tool_used\ntool: Bash\nmin: 1\n---\n`
  );
  write(
    'evals/sample-case/graders/file-check.md',
    `---\ntype: regex\npattern: 'OK'\ntarget:\n  source: file\n  path: out.txt\n---\n`
  );
  // Non-case results directory should be ignored
  write('evals/results/run-1.json', '{}\n');

  write(
    'evals/README.md',
    `# Eval Suite\n\n## Skill Cases\n\n| Case | Skill under test | Asserts |\n|------|------------------|---------|\n| \`sample-case\` | pr-description | Sample check |\n`
  );

  write(
    'README.md',
    `# demo-toolkit\n\n## What's Inside\n\n### Agents (2)\n\n| Agent | What It Does |\n|-------|--------------|\n| \`code-reviewer\` | Reviews code |\n| \`finding-triage\` | Triages findings |\n\n### Skills (2)\n\n| Skill | What It Does |\n|-------|--------------|\n| \`pr-description\` | PR descriptions |\n| \`commit-message\` | Commit messages |\n\n## Directory Structure\n\n\`\`\`\ndemo-toolkit/\n├── .claude-plugin/\n│   ├── plugin.json\n│   └── marketplace.json\n├── agents/\n│   ├── code-reviewer.md\n│   └── finding-triage.md\n├── skills/\n│   ├── pr-description/\n│   │   └── SKILL.md\n│   └── commit-message/\n│       └── SKILL.md\n└── README.md\n\`\`\`\n`
  );

  return { dir, write };
}

test('real repository passes all 5 consistency checks', () => {
  const res = checkRepo(REPO_ROOT);
  assert.equal(
    res.ok,
    true,
    `Expected real repo to pass checkRepo, got errors:\n${res.errors
      .map((e) => `[${e.check}] ${e.message}`)
      .join('\n')}`
  );
  assert.equal(res.checks.length, 5);
  assert.ok(res.checks.every((c) => c.ok));
});

test('parseFrontmatter: parses scalars, blocks, arrays, nested objects, quotes, and comments', () => {
  const md = [
    '---',
    'name: demo-agent # inline comment',
    'description: >',
    '  Line one',
    '  line two.',
    "pattern: 'don''t fail # not a comment'",
    'quoted_escape: "path\\\\" # comment after escaped backslash',
    'allowed_tools: [Read, "Write", \'Edit\']',
    'tools:',
    '  - Read',
    '  - Bash',
    'target:',
    '  source: file',
    '  path: pr-body.md',
    '---',
    '# Body',
  ].join('\n');

  const res = parseFrontmatter(md);
  assert.equal(res.ok, true);
  assert.equal(res.data.name, 'demo-agent');
  assert.equal(res.data.description, 'Line one line two.');
  assert.equal(res.data.pattern, "don't fail # not a comment");
  assert.equal(res.data.quoted_escape, 'path\\');
  assert.deepEqual(res.data.allowed_tools, ['Read', 'Write', 'Edit']);
  assert.deepEqual(res.data.tools, ['Read', 'Bash']);
  assert.deepEqual({ ...res.data.target }, { source: 'file', path: 'pr-body.md' });
});

test('parseFrontmatter: rejects malformed YAML frontmatter', () => {
  assert.equal(parseFrontmatter('# No frontmatter').ok, false);
  assert.equal(parseFrontmatter('---\nname: unclosed\n').ok, false);
  assert.equal(parseFrontmatter('---\n\tname: tab\n---\n').ok, false);
  assert.equal(parseFrontmatter('---\n  orphan: indent\n---\n').ok, false);
  assert.equal(parseFrontmatter('---\nname: a\nname: b\n---\n').ok, false);
  assert.equal(parseFrontmatter('---\nname: "unclosed\n---\n').ok, false);
  assert.equal(parseFrontmatter("---\nname: 'unclosed\n---\n").ok, false);
  assert.equal(parseFrontmatter('---\nallowed_tools: [Read, Write\n---\n').ok, false);
  assert.equal(parseFrontmatter('---\nallowed_tools: [Read, , Write]\n---\n').ok, false);
  assert.equal(parseFrontmatter('---\nnot-a-kv-line\n---\n').ok, false);
  assert.equal(parseFrontmatter('---\nname:nospace\n---\n').ok, false);
});

test('synthetic fixture repo passes checkRepo cleanly', () => {
  const { dir } = createValidFixtureRepo();
  try {
    const res = checkRepo(dir);
    assert.equal(res.ok, true, JSON.stringify(res.errors, null, 2));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkManifests: catches invalid JSON, version drift, wrong source, and missing entry', () => {
  const { dir, write } = createValidFixtureRepo();
  try {
    // Version mismatch
    write(
      '.claude-plugin/marketplace.json',
      JSON.stringify({
        name: 'demo-marketplace',
        plugins: [{ name: 'demo-toolkit', source: './', version: '9.9.9' }],
      })
    );
    let res = checkManifests(dir);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => /does not match/.test(e)));

    // Non-"./" source
    write(
      '.claude-plugin/marketplace.json',
      JSON.stringify({
        name: 'demo-marketplace',
        plugins: [{ name: 'demo-toolkit', source: 'github', version: '1.2.3' }],
      })
    );
    res = checkManifests(dir);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => /"source" must be "\.\/"/.test(e)));

    // Missing matching plugin name
    write(
      '.claude-plugin/marketplace.json',
      JSON.stringify({
        name: 'demo-marketplace',
        plugins: [{ name: 'other-plugin', source: './', version: '1.2.3' }],
      })
    );
    res = checkManifests(dir);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => /no plugin entry found with name "demo-toolkit"/.test(e)));

    // Invalid JSON
    write('.claude-plugin/plugin.json', '{ broken json');
    res = checkManifests(dir);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => /invalid JSON/.test(e)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkComponentFrontmatter: catches missing frontmatter, name mismatch, and missing description', () => {
  const { dir, write } = createValidFixtureRepo();
  try {
    // Agent name mismatch
    write(
      'agents/code-reviewer.md',
      '---\nname: wrong-name\ndescription: Reviews code.\n---\n# Body\n'
    );
    // Skill missing description
    write('skills/commit-message/SKILL.md', '---\nname: commit-message\n---\n# Body\n');
    // Skill directory missing SKILL.md
    fs.mkdirSync(path.join(dir, 'skills', 'empty-skill'), { recursive: true });

    const res = checkComponentFrontmatter(dir);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => /agents\/code-reviewer\.md.*does not match filename/.test(e)));
    assert.ok(
      res.errors.some((e) => /skills\/commit-message\/SKILL\.md.*missing non-empty "description"/.test(e))
    );
    assert.ok(res.errors.some((e) => /skills\/empty-skill\/SKILL\.md: file not found/.test(e)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkEvals: catches bad prompt frontmatter, missing grader type/weight, and README drift', () => {
  const { dir, write } = createValidFixtureRepo();
  try {
    // Case missing allowed_tools and missing weight on llm grader, not in evals/README.md
    write('evals/broken-case/prompt.md', '---\nmax_turns: 0\n---\nPrompt.\n');
    write('evals/broken-case/graders/judge.md', '---\ntype: llm\n---\nCheck.\n');
    write('evals/broken-case/graders/no-type.md', '---\ntool: Bash\n---\n');

    // Case with empty graders dir
    write('evals/no-graders/prompt.md', '---\nmax_turns: 10\nallowed_tools: [Read]\n---\nPrompt.\n');
    fs.mkdirSync(path.join(dir, 'evals/no-graders/graders'), { recursive: true });

    // Stale and duplicate rows in evals/README.md
    write(
      'evals/README.md',
      [
        '# Eval Suite',
        '| Case | Skill | Asserts |',
        '|------|-------|---------|',
        '| `sample-case` | pr-description | First |',
        '| `sample-case` | pr-description | Dup |',
        '| `ghost-case` | pr-description | Stale |',
      ].join('\n')
    );

    const res = checkEvals(dir);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => /broken-case\/prompt\.md.*"max_turns"/.test(e)));
    assert.ok(res.errors.some((e) => /broken-case\/prompt\.md.*"allowed_tools"/.test(e)));
    assert.ok(res.errors.some((e) => /broken-case\/graders\/judge\.md.*"weight"/.test(e)));
    assert.ok(res.errors.some((e) => /broken-case\/graders\/no-type\.md.*missing non-empty "type"/.test(e)));
    assert.ok(res.errors.some((e) => /no-graders\/graders\/: no grader \.md files found/.test(e)));
    assert.ok(res.errors.some((e) => /missing table row for eval case "broken-case"/.test(e)));
    assert.ok(res.errors.some((e) => /stale table row "ghost-case"/.test(e)));
    assert.ok(res.errors.some((e) => /duplicate table row for eval "sample-case"/.test(e)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkReadmeRoster: catches missing/stale agents & skills in tables, heading counts, and directory tree', () => {
  const { dir, write } = createValidFixtureRepo();
  try {
    write(
      'README.md',
      [
        '# demo-toolkit',
        '### Agents (99)',
        '| Agent | What It Does |',
        '|-------|--------------|',
        '| `code-reviewer` | Reviews code |',
        '| `ghost-agent` | Gone |',
        '### Skills (2)',
        '| Skill | What It Does |',
        '|-------|--------------|',
        '| `pr-description` | PR descriptions |',
        '| `pr-description` | Duplicate |',
        '## Directory Structure',
        '```',
        'demo-toolkit/',
        '├── agents/',
        '│   └── code-reviewer.md',
        '├── skills/',
        '│   ├── pr-description/',
        '│   └── ghost-skill/',
        '└── README.md',
        '```',
      ].join('\n')
    );

    const res = checkReadmeRoster(dir);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => /"### Agents \(99\)" count does not match 2/.test(e)));
    assert.ok(res.errors.some((e) => /Agents table is missing agent "finding-triage"/.test(e)));
    assert.ok(res.errors.some((e) => /Agents table lists unknown agent "ghost-agent"/.test(e)));
    assert.ok(res.errors.some((e) => /Skills table is missing skill "commit-message"/.test(e)));
    assert.ok(res.errors.some((e) => /Skills table has duplicate row for "pr-description"/.test(e)));
    assert.ok(res.errors.some((e) => /Directory Structure tree is missing "agents\/finding-triage\.md"/.test(e)));
    assert.ok(res.errors.some((e) => /Directory Structure tree is missing "skills\/commit-message\/"/.test(e)));
    assert.ok(res.errors.some((e) => /Directory Structure tree lists unknown "skills\/ghost-skill\/"/.test(e)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkSeverityScale: detects verbatim drift and prints line-by-line diff', () => {
  const { dir, write } = createValidFixtureRepo();
  try {
    const drifted = SAMPLE_SEVERITY_SCALE.replace(
      'A one-line fix for a real race is still HIGH.',
      'A one-line fix for a real race is MEDIUM.'
    );
    write(
      'agents/code-reviewer.md',
      `---\nname: code-reviewer\ndescription: Reviews diffs.\n---\n\n## Severity and Tags\n\nIntro.\n\n${drifted}\n\nEvery finding is also tagged:\n`
    );

    const res = checkSeverityScale(dir);
    assert.equal(res.ok, false);
    assert.equal(res.errors.length, 1);
    assert.match(res.errors[0], /skills\/pr-description\/SKILL\.md:\d+-\d+/);
    assert.match(res.errors[0], /agents\/code-reviewer\.md:\d+-\d+/);
    assert.match(res.errors[0], /^- A one-line fix for a real race is still HIGH\.$/m);
    assert.match(res.errors[0], /^\+ A one-line fix for a real race is MEDIUM\.$/m);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('diffLines: produces expected unified diff lines', () => {
  const diff = diffLines(['a', 'b', 'c'], ['a', 'x', 'c', 'd']);
  assert.deepEqual(diff, ['  a', '- b', '+ x', '  c', '+ d']);
});

test('main(): CLI entry point handles --help, --repo, --json, failures, and invalid args', () => {
  const { dir, write } = createValidFixtureRepo();
  try {
    assert.equal(main(['--help']), 0);
    assert.equal(main(['--repo', REPO_ROOT]), 0);
    assert.equal(main(['--repo', dir, '--json']), 0);
    assert.equal(main(['--unknown']), 2);
    assert.equal(main(['--repo']), 2);
    assert.equal(main(['--repo', path.join(dir, 'does-not-exist')]), 2);

    // Introduce a failure and verify exit code 1
    write(
      '.claude-plugin/plugin.json',
      JSON.stringify({ name: 'demo-toolkit', version: '9.0.0' })
    );
    assert.equal(main(['--repo', dir]), 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
