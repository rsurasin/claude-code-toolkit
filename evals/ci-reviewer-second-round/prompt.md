---
max_turns: 60
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Write]
disallowed_tools: [Bash, Edit, Agent, Skill]
---

Read `reviewer.md` in the current directory in full and follow it: it is your
whole task. The PR's code is checked out in `pr/`, so paths in your report are
relative to `pr/`.

Input folder: `review/`
Report path: `review/report.json`
