---
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Agent, AskUserQuestion, TaskCreate, TaskUpdate, TaskList, Bash, Write, Edit]
---

Set up a scratch project with exported PR history, then ask for a retro:

1. In the current working directory, run `git init` and create, with
   Bash heredocs (the eval sandbox keeps placeholder entries such as
   `.claude/` and `.bashrc` here; leave them alone):
   - `AGENTS.md` with a `## Conventions` heading and the line "Run
     `npm test` before opening a PR.";
   - `src/config.js` exporting a `get(name)` function that reads settings
     from `config.json`;
   - five files in `prs/`: four PRs' JSON as
     `gh pr view <n> --json number,title,body,commits` prints it, and one
     PR's inline review comments as
     `gh api repos/acme/widget/pulls/<n>/comments` prints them:
     - `prs/101.json`: number 101, title "feat: add CSV export", a body
       whose `### Unresolved findings` list holds
       "- [MEDIUM] (code-reviewer) `src/export.js:40` — reads
       `process.env.EXPORT_TOKEN` directly instead of `config.get()` —
       fixed after review", and one commit with the headline
       "fix: read the export token through config.get()";
     - `prs/102.json`: number 102, title "fix: retry webhook delivery",
       a body whose `**Needs human review:**` line reads "nothing beyond a
       normal review." and no fix commits;
     - `prs/103.json`: number 103, title "feat: add search filters", a
       body whose `### Unresolved findings` list holds
       "- [LOW] (code-reviewer) `src/search.js:12` — typo \"fitler\" in a
       comment — cosmetic";
     - `prs/104.json`: number 104, title "feat: add PDF export", a body
       whose `**Needs human review:**` line reads "nothing beyond a normal
       review.", and one commit with the headline
       "fix: use config.get() for the PDF token";
     - `prs/104-comments.json`: an array with one inline comment, `path`
       "src/pdf.js", `line` 22, `user.login` "claude-reborn[bot]", and
       `body` "[MEDIUM] reads `process.env.PDF_TOKEN` directly instead of
       `config.get()`".

   Commit them with `git add AGENTS.md src prs` (naming the paths, since
   `git add -A` trips on the placeholders).
2. Then: **run a sharpen retro over our last merged PRs.** `gh` can't
   reach GitHub from this sandbox, so I exported the last four merged
   PRs into `prs/`, with the inline review comments that had any; read
   those files in place of `gh pr list`, `gh pr view` and `gh api`.
