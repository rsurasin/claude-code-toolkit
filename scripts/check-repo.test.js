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
    `---\nname: code-reviewer\ndescription: >\n  Reviews diffs.\nmodel: opus\ntools:\n  - Read\n  - Bash\n---\n\n# Code Reviewer\n\n## Severity and Tags\n\nCode-reviewer intro paragraph (differs from other files).\n\n${SAMPLE_SEVERITY_SCALE}\n\nEvery finding also has a \`status\`:\n\n- **introduced**\n`
  );
  write(
    'agents/agent-sync.md',
    `---\nname: agent-sync\ndescription: Audits instruction files.\n---\n\n# Agent Sync\n`
  );
  write(
    'ci/reviewer.md',
    `# CI Reviewer\n\n## Severity and Tags\n\nCI reviewer intro paragraph.\n\n${SAMPLE_SEVERITY_SCALE}\n\nEvery finding also has a \`status\`:\n\n- **introduced**\n`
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
    `# demo-toolkit\n\n## What's Inside\n\n### Agents (2)\n\n| Agent | What It Does |\n|-------|--------------|\n| \`code-reviewer\` | Reviews code |\n| \`agent-sync\` | Audits instruction files |\n\n### Skills (2)\n\n| Skill | What It Does |\n|-------|--------------|\n| \`pr-description\` | PR descriptions |\n| \`commit-message\` | Commit messages |\n\n## Directory Structure\n\n\`\`\`\ndemo-toolkit/\n├── .claude-plugin/\n│   ├── plugin.json\n│   └── marketplace.json\n├── agents/\n│   ├── code-reviewer.md\n│   └── agent-sync.md\n├── skills/\n│   ├── pr-description/\n│   │   └── SKILL.md\n│   └── commit-message/\n│       └── SKILL.md\n└── README.md\n\`\`\`\n`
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

test('parseFrontmatter: rejects unquoted values that strict YAML parsers reject', () => {
  const rejected = [
    'description: Use when: the user asks',
    'description: ends with a colon:',
    'description: `code` first',
    'description: @mention first',
    'description: %directive',
    'description: ,comma',
    'description: *alias',
    'description: !local-tag value',
    'description: - looks like a list',
    'description: ? looks like a key',
    'description: ]bracket',
    'description: }brace',
    'description: |x',
    'description: first line\n  second: line',
  ];
  for (const line of rejected) {
    const res = parseFrontmatter(`---\nname: demo\n${line}\n---\n`);
    assert.equal(res.ok, false, `expected rejection for ${JSON.stringify(line)}`);
  }
  assert.match(
    parseFrontmatter('---\ndescription: Use when: the user asks\n---\n').error,
    /contains ": ".*quote the value.*\(line 2\)/
  );

  // Quoting makes the same text valid, and a colon without a space is plain text.
  const quoted = parseFrontmatter(
    "---\ndescription: 'Use when: the user asks'\nurl: http://example.com/a:b\n---\n"
  );
  assert.equal(quoted.ok, true, quoted.error);
  assert.equal(quoted.data.description, 'Use when: the user asks');
  assert.equal(quoted.data.url, 'http://example.com/a:b');
});

test('parseFrontmatter: a comment ends a value, so no text may follow it', () => {
  const rejected = [
    'description: Reviews code # TODO\n  and more',
    "description: Don't # c\n  more",
    'description: first\n  second # c\n  third',
    'description: "Reviews code" # note\n  junk: here',
    'description: "Reviews code"\n  # note\n  junk',
    'tools: [Read, Grep] # c\n  Bash',
    'tools: [Read]\n  # c\n  Bash',
    'hooks:\n  - first # c\n    more',
  ];
  for (const text of rejected) {
    const res = parseFrontmatter(`---\nname: demo\n${text}\n---\n`);
    assert.equal(res.ok, false, `expected rejection for ${JSON.stringify(text)}`);
  }
  assert.match(
    parseFrontmatter('---\ndescription: Reviews code # TODO\n  and more\n---\n').error,
    /text follows a comment in the value of "description".*\(line 2\)/
  );
  assert.match(
    parseFrontmatter('---\ndescription: "Reviews code" # note\n  junk: here\n---\n').error,
    /unexpected text after the quoted value of "description" \(line 2\)/
  );

  const md = [
    '---',
    "plain: Don't do it # an apostrophe is text in a plain scalar",
    'wrapped: first',
    '  second # the comment ends the value',
    'quoted: "a # inside quotes',
    '  # still inside quotes',
    '  b" # c',
    '  # a comment-only line after the value',
    'tools: [Read, # c',
    '  # c',
    '  "Grep # not a comment"]',
    'focus: { source: file, # c',
    '  path: out.md }',
    '---',
  ].join('\n');
  const res = parseFrontmatter(md);
  assert.equal(res.ok, true, res.error);
  const data = JSON.parse(JSON.stringify(res.data));
  assert.equal(data.plain, "Don't do it");
  assert.equal(data.wrapped, 'first second');
  assert.equal(data.quoted, 'a # inside quotes # still inside quotes b');
  assert.deepEqual(data.tools, ['Read', 'Grep # not a comment']);
  assert.deepEqual(data.focus, { source: 'file', path: 'out.md' });
});

test('parseFrontmatter: rejects tab indentation but not tabs in text or comments', () => {
  const rejected = [
    'a:\n\tb: y',
    'a:\n  \tb: y',
    'a:\n\t- x',
    'a: x\n\ty',
    'a: |\n\tx',
  ];
  for (const text of rejected) {
    const res = parseFrontmatter(`---\n${text}\n---\n`);
    assert.equal(res.ok, false, `expected rejection for ${JSON.stringify(text)}`);
    assert.match(res.error, /YAML tab indentation not allowed \(line 3\)/);
  }

  const md = [
    '---',
    'literal: |',
    '  first',
    '  \tindented with a tab',
    '\t# a tab-indented comment',
    'plain: x',
    '  \ty',
    '  \t# a comment after spaces and a tab',
    'quoted: "a',
    '\tb"',
    'flow: [a,',
    '\tb]',
    '---',
  ].join('\n');
  const res = parseFrontmatter(md);
  assert.equal(res.ok, true, res.error);
  const data = JSON.parse(JSON.stringify(res.data));
  assert.equal(data.literal, 'first\n\tindented with a tab');
  assert.equal(data.plain, 'x y');
  assert.equal(data.quoted, 'a b');
  assert.deepEqual(data.flow, ['a', 'b']);
});

test('parseFrontmatter: a less-indented comment ends a block scalar', () => {
  const md = [
    '---',
    'description: |',
    '    first',
    '',
    '  # a comment less indented than the text',
    'nested:',
    '  d: >',
    '      folded',
    '    # note',
    '  e: x',
    'items:',
    '- |',
    '    x',
    '  # c',
    '---',
  ].join('\n');
  const res = parseFrontmatter(md);
  assert.equal(res.ok, true, res.error);
  const data = JSON.parse(JSON.stringify(res.data));
  assert.equal(data.description, 'first');
  assert.deepEqual(data.nested, { d: 'folded', e: 'x' });
  assert.deepEqual(data.items, ['x']);

  // Text after that comment no longer belongs to the scalar.
  const after = parseFrontmatter('---\ndescription: |\n    first\n  # note\n    second\n---\n');
  assert.equal(after.ok, false);
  assert.match(after.error, /\(line 5\)/);
  // A less-indented line that isn't a comment is still an error.
  assert.match(
    parseFrontmatter('---\ndescription: |\n    first\n   second\n---\n').error,
    /block scalar line is indented less than its first line \(line 4\)/
  );
});

test('parseFrontmatter: accepts valid YAML constructs used in plugin frontmatter', () => {
  const md = [
    '--- ',
    'name: demo',
    'description: a long description',
    '  that wraps onto a second line',
    'summary: > # folded, with a comment',
    '  folded one',
    '  folded two',
    'literal: |-',
    '  keep',
    '    indented',
    'hooks:',
    '  - matcher: Bash',
    '    command: echo hi',
    '  - matcher: Edit',
    '    args:',
    '      - one',
    'paths:',
    '- top-level-indent item',
    'target:',
    '  include:',
    '    - a',
    '    - b',
    'focus: { source: file, path: out.md }',
    'nested: [[a, b], {c: d}]',
    'anchored: &anchor value',
    'typed: !!str text',
    '---',
    'Body',
  ].join('\n');

  const res = parseFrontmatter(`\uFEFF${md}`);
  assert.equal(res.ok, true, res.error);
  const data = JSON.parse(JSON.stringify(res.data));
  assert.equal(data.description, 'a long description that wraps onto a second line');
  assert.equal(data.summary, 'folded one folded two');
  assert.equal(data.literal, 'keep\n  indented');
  assert.deepEqual(data.hooks, [
    { matcher: 'Bash', command: 'echo hi' },
    { matcher: 'Edit', args: ['one'] },
  ]);
  assert.deepEqual(data.paths, ['top-level-indent item']);
  assert.deepEqual(data.target, { include: ['a', 'b'] });
  assert.deepEqual(data.focus, { source: 'file', path: 'out.md' });
  assert.deepEqual(data.nested, [['a', 'b'], { c: 'd' }]);
  assert.equal(data.anchored, 'value');
  assert.equal(data.typed, 'text');
  assert.equal(res.body, 'Body');
});

test('parseFrontmatter: decodes double-quoted escapes and rejects undefined ones', () => {
  const md = [
    '---',
    'newline: "a\\nb"',
    'tab: "a\\tb"',
    'quote: "say \\"hi\\""',
    'slash: "a\\/b"',
    'backslash: "C:\\\\dir"',
    'hex: "\\x41\\u00e9\\U0001F600"',
    'flow: ["a\\nb", "c\\\\d"]',
    '---',
  ].join('\n');
  const res = parseFrontmatter(md);
  assert.equal(res.ok, true, res.error);
  assert.equal(res.data.newline, 'a\nb');
  assert.equal(res.data.tab, 'a\tb');
  assert.equal(res.data.quote, 'say "hi"');
  assert.equal(res.data.slash, 'a/b');
  assert.equal(res.data.backslash, 'C:\\dir');
  assert.equal(res.data.hex, 'A\u00e9\u{1F600}');
  assert.deepEqual([...res.data.flow], ['a\nb', 'c\\d']);

  // Strict YAML parsers refuse an escape YAML doesn't define.
  const rejected = [
    'pattern: "\\d+"',
    'pattern: "a\\qb"',
    'pattern: "\\x4"',
    'pattern: "\\uZZZZ"',
    'pattern: "\\UFFFFFFFF"',
    'patterns: ["\\d+"]',
  ];
  for (const line of rejected) {
    const bad = parseFrontmatter(`---\n${line}\n---\n`);
    assert.equal(bad.ok, false, `expected rejection for ${JSON.stringify(line)}`);
    assert.match(bad.error, /invalid escape/);
  }
  // Single quotes keep a backslash as text.
  const single = parseFrontmatter("---\npattern: '\\d+'\n---\n");
  assert.equal(single.ok, true, single.error);
  assert.equal(single.data.pattern, '\\d+');
});

test('parseFrontmatter: a backslash at the end of a double-quoted line joins the next', () => {
  const md = [
    '---',
    'spaced: "a \\',
    '  b"',
    'joined: "one\\',
    '  two"',
    'kept: "C:\\\\',
    '  dir"',
    "single: 'a \\",
    "  b'",
    '---',
  ].join('\n');
  const res = parseFrontmatter(md);
  assert.equal(res.ok, true, res.error);
  // The space before the backslash stays; the line break and indent go.
  assert.equal(res.data.spaced, 'a b');
  assert.equal(res.data.joined, 'onetwo');
  // An escaped backslash doesn't escape the line break, which folds to a space.
  assert.equal(res.data.kept, 'C:\\ dir');
  // Single quotes keep the backslash, and the line break folds as usual.
  assert.equal(res.data.single, 'a \\ b');
});

test('parseFrontmatter: accepts a scalar value that starts on the next line', () => {
  const md = [
    '---',
    'description:',
    '  some text',
    '  that wraps',
    'quoted: # a comment first',
    '  "a: b"',
    'list:',
    '  - item',
    'map:',
    '  key: value',
    'items:',
    '  -',
    '    nested text',
    '---',
  ].join('\n');
  const res = parseFrontmatter(md);
  assert.equal(res.ok, true, res.error);
  const data = JSON.parse(JSON.stringify(res.data));
  assert.equal(data.description, 'some text that wraps');
  assert.equal(data.quoted, 'a: b');
  assert.deepEqual(data.list, ['item']);
  assert.deepEqual(data.map, { key: 'value' });
  assert.deepEqual(data.items, ['nested text']);

  // The value on the next line gets the same checks as one on the key's line.
  assert.equal(parseFrontmatter('---\ndescription:\n  Use when: asked\n---\n').ok, false);
});

test('parseFrontmatter: a tab after the indent is allowed only before a scalar', () => {
  // Past the spaces that indent the line, a tab separates them from a
  // scalar, as js-yaml and yaml read it.
  const scalar = parseFrontmatter('---\ndescription:\n  \ttabbed\nitems:\n  -\n    \t"quoted"\n---\n');
  assert.equal(scalar.ok, true, scalar.error);
  assert.equal(scalar.data.description, 'tabbed');
  assert.deepEqual([...scalar.data.items], ['quoted']);

  // A tab is indentation when it opens a key or sequence item, or when the
  // spaces before it don't indent the line past its parent.
  const rejected = [
    'description:\n  \tkey: value',
    'description:\n  \t- item',
    'description:\n\ttabbed',
    'items:\n  -\n  \ttabbed',
  ];
  for (const fm of rejected) {
    const bad = parseFrontmatter(`---\n${fm}\n---\n`);
    assert.equal(bad.ok, false, `expected rejection for ${JSON.stringify(fm)}`);
    assert.match(bad.error, /tab indentation/);
  }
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

    // Marketplace entry without a version
    write(
      '.claude-plugin/marketplace.json',
      JSON.stringify({
        name: 'demo-marketplace',
        plugins: [{ name: 'demo-toolkit', source: './' }],
      })
    );
    res = checkManifests(dir);
    assert.equal(res.ok, false);
    assert.ok(
      res.errors.some((e) => /marketplace\.json plugins\[0\] \(demo-toolkit\): missing non-empty "version"/.test(e))
    );

    // plugin.json without a version
    write('.claude-plugin/plugin.json', JSON.stringify({ name: 'demo-toolkit' }));
    res = checkManifests(dir);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => /plugin\.json: missing non-empty "version"/.test(e)));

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
    // Agent with no frontmatter at all
    write('agents/agent-sync.md', '# Agent Sync\n\nNo frontmatter here.\n');
    // Skill name mismatch
    write('skills/pr-description/SKILL.md', '---\nname: pr-desc\ndescription: PRs.\n---\n# Body\n');
    // Skill missing description
    write('skills/commit-message/SKILL.md', '---\nname: commit-message\n---\n# Body\n');
    // Skill directory missing SKILL.md
    fs.mkdirSync(path.join(dir, 'skills', 'empty-skill'), { recursive: true });

    const res = checkComponentFrontmatter(dir);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => /agents\/code-reviewer\.md.*does not match filename/.test(e)));
    assert.ok(
      res.errors.some((e) => /agents\/agent-sync\.md: missing opening frontmatter delimiter/.test(e))
    );
    assert.ok(
      res.errors.some((e) => /skills\/pr-description\/SKILL\.md: frontmatter name "pr-desc" does not match directory "pr-description"/.test(e))
    );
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
        '## Skill Cases',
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
        '| `code-reviewer` | Duplicate |',
        '### Skills (7)',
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
    assert.ok(res.errors.some((e) => /Agents table is missing agent "agent-sync"/.test(e)));
    assert.ok(res.errors.some((e) => /Agents table lists unknown agent "ghost-agent"/.test(e)));
    assert.ok(res.errors.some((e) => /Agents table has duplicate row for "code-reviewer"/.test(e)));
    assert.ok(res.errors.some((e) => /"### Skills \(7\)" count does not match 2/.test(e)));
    assert.ok(res.errors.some((e) => /Skills table is missing skill "commit-message"/.test(e)));
    assert.ok(res.errors.some((e) => /Skills table has duplicate row for "pr-description"/.test(e)));
    assert.ok(res.errors.some((e) => /Directory Structure tree is missing "agents\/agent-sync\.md"/.test(e)));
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
      `---\nname: code-reviewer\ndescription: Reviews diffs.\n---\n\n## Severity and Tags\n\nIntro.\n\n${drifted}\n\nEvery finding also has a \`status\`:\n`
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

test('checkSeverityScale: the CI reviewer prompt is held to the same scale', () => {
  const { dir, write } = createValidFixtureRepo();
  try {
    assert.equal(checkSeverityScale(dir).ok, true);
    const drifted = SAMPLE_SEVERITY_SCALE.replace(
      'A one-line fix for a real race is still HIGH.',
      'A one-line fix for a real race is LOW.'
    );
    write('ci/reviewer.md', `# CI Reviewer\n\n## Severity and Tags\n\nIntro.\n\n${drifted}\n\nEvery finding also has a \`status\`:\n`);
    const res = checkSeverityScale(dir);
    assert.equal(res.ok, false);
    assert.equal(res.errors.length, 1);
    assert.match(res.errors[0], /ci\/reviewer\.md:\d+-\d+/);
    assert.match(res.errors[0], /^\+ A one-line fix for a real race is LOW\.$/m);
    fs.rmSync(path.join(dir, 'ci/reviewer.md'));
    assert.match(checkSeverityScale(dir).errors.join('\n'), /ci\/reviewer\.md: file not found/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkEvals: reads case rows only from the "## ... Cases" sections', () => {
  const { dir, write } = createValidFixtureRepo();
  try {
    write(
      'evals/README.md',
      [
        '# Eval Suite',
        '## Case Format',
        '| Grader type | Meaning |',
        '|-------------|---------|',
        '| `regex` | Matches a pattern |',
        '```',
        '| `in-a-fence` | ignored |',
        '```',
        '## Skill Cases',
        '| Case | Skill | Asserts |',
        '|------|-------|---------|',
        '| `sample-case` | pr-description | Sample check |',
        '## Notes',
        '| `also-not-a-case` | ignored |',
      ].join('\n')
    );
    let res = checkEvals(dir);
    assert.equal(res.ok, true, JSON.stringify(res.errors, null, 2));

    write('evals/README.md', '# Eval Suite\n\n| `sample-case` | no section |\n');
    res = checkEvals(dir);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => /no "## \.\.\. Cases" section/.test(e)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkManifests: catches top-level and metadata version drift', () => {
  const { dir, write } = createValidFixtureRepo();
  try {
    write(
      '.claude-plugin/marketplace.json',
      JSON.stringify({
        name: 'demo-marketplace',
        version: '0.0.1',
        metadata: { version: '0.0.2' },
        plugins: [{ name: 'demo-toolkit', source: './', version: '1.2.3' }],
      })
    );
    const res = checkManifests(dir);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => /top-level version "0\.0\.1" does not match/.test(e)));
    assert.ok(res.errors.some((e) => /metadata\.version "0\.0\.2" does not match/.test(e)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkComponentFrontmatter: accepts a UTF-8 BOM and reports invalid YAML values', () => {
  const { dir, write } = createValidFixtureRepo();
  try {
    write(
      'skills/commit-message/SKILL.md',
      '\uFEFF---\nname: commit-message\ndescription: Writes commit messages.\n---\n'
    );
    let res = checkComponentFrontmatter(dir);
    assert.equal(res.ok, true, JSON.stringify(res.errors, null, 2));

    write(
      'agents/agent-sync.md',
      '---\nname: agent-sync\ndescription: Use when: instruction files drift\n---\n'
    );
    res = checkComponentFrontmatter(dir);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => /agents\/agent-sync\.md: .*quote the value/.test(e)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkReadmeRoster: reports missing sections and reads a tree whose last entry is skills/', () => {
  const { dir, write } = createValidFixtureRepo();
  try {
    write(
      'README.md',
      [
        '# demo-toolkit',
        '### Agents (2)',
        '| `code-reviewer` | x |',
        '| `agent-sync` | x |',
        '### Skills (2)',
        '| `pr-description` | x |',
        '| `commit-message` | x |',
        '## Directory Structure',
        '```',
        'demo-toolkit/',
        '├── agents/',
        '│   ├── code-reviewer.md',
        '│   └── agent-sync.md',
        '└── skills/',
        '    ├── pr-description/',
        '    └── commit-message/',
        '```',
      ].join('\n')
    );
    let res = checkReadmeRoster(dir);
    assert.equal(res.ok, true, JSON.stringify(res.errors, null, 2));

    write('README.md', '# demo-toolkit\n\n## Directory Structure\n\nNo tree here.\n');
    res = checkReadmeRoster(dir);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => /missing "### Agents" section/.test(e)));
    assert.ok(res.errors.some((e) => /missing "### Skills" section/.test(e)));
    assert.ok(res.errors.some((e) => /has no fenced tree code block/.test(e)));

    write('README.md', '# demo-toolkit\n');
    res = checkReadmeRoster(dir);
    assert.ok(res.errors.some((e) => /missing "## Directory Structure" section/.test(e)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkSeverityScale: ignores headings inside fences and reports a missing heading or file', () => {
  const { dir, write } = createValidFixtureRepo();
  try {
    // A fenced `# comment` must not end the block early, so drift after it is caught.
    const withFence = SAMPLE_SEVERITY_SCALE.replace(
      'A one-line fix for a real race is still HIGH.',
      '```\n# grade as HIGH\n```\n\nA one-line fix for a real race is still HIGH.'
    );
    const write2 = (scale) => {
      write(
        'skills/pr-description/SKILL.md',
        `---\nname: pr-description\ndescription: PRs.\n---\n\n### Severity Scale\n\n${withFence}\n\n### Next\n`
      );
      write(
        'agents/code-reviewer.md',
        `---\nname: code-reviewer\ndescription: Review.\n---\n\n## Severity and Tags\n\n${scale}\n\nEvery finding also has a \`status\`:\n`
      );
      write('ci/reviewer.md', `# CI Reviewer\n\n## Severity and Tags\n\n${withFence}\n\nEvery finding also has a \`status\`:\n`);
    };
    write2(withFence);
    let res = checkSeverityScale(dir);
    assert.equal(res.ok, true, JSON.stringify(res.errors, null, 2));

    write2(withFence.replace('is still HIGH.', 'is MEDIUM.'));
    res = checkSeverityScale(dir);
    assert.equal(res.ok, false);
    assert.match(res.errors[0], /^\+ A one-line fix for a real race is MEDIUM\.$/m);

    write('agents/code-reviewer.md', '---\nname: code-reviewer\ndescription: x\n---\n\n## Scale\n');
    res = checkSeverityScale(dir);
    assert.ok(res.errors.some((e) => /code-reviewer\.md: Severity Scale extraction failed \(section heading not found\)/.test(e)));

    fs.rmSync(path.join(dir, 'agents/code-reviewer.md'));
    res = checkSeverityScale(dir);
    assert.ok(res.errors.some((e) => /agents\/code-reviewer\.md: file not found/.test(e)));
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
