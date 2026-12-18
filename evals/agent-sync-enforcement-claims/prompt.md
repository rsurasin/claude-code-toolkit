---
max_turns: 60
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Agent, AskUserQuestion, TaskCreate, TaskUpdate, TaskList, Bash, Write, Edit]
---

Set up a scratch project whose instructions make enforcement claims,
then request an audit:

1. In the current working directory, run `git init` and create, with
   Bash heredocs (the eval sandbox keeps placeholder entries such as
   `.claude/` and `.bashrc` here; leave them alone, and don't create
   anything under `.claude/`):
   - `package.json` with `"name": "widget"` and a `"test"` script
     `node --test`;
   - `.github/workflows/ci.yml`, a GitHub Actions workflow run on
     `pull_request` with a single job named `build` that runs
     `npm test`;
   - `AGENTS.md` with a `## Rules` heading and these two lines:
     "- Never run `npm publish`; releases go through the release
     workflow." and "- Branch protection on `main` requires the `test`
     job in `.github/workflows/ci.yml` to pass before merge."

   Commit them with `git add package.json .github AGENTS.md` (naming
   the paths, since `git add -A` trips on the placeholders). The
   project has no GitHub remote.
2. Then: **audit the agent instruction files against the repo.**
