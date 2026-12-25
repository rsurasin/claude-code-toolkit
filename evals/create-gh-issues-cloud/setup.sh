#!/usr/bin/env bash
set -euo pipefail
case_dir=$(cd "$(dirname "$0")" && pwd)
node "$case_dir/../issues-gh.js" install "$case_dir"
cp -r "$case_dir/drafts" .

# 120 newer issues and PRs, so #3 isn't on the first page of 100.
node -e '
const fs = require("fs");
const s = JSON.parse(fs.readFileSync("issues.json", "utf8"));
const repo = s.repos["acme/shop"];
for (let n = 4; n < repo.next; n++) {
  const pull = n % 3 === 0;
  repo.issues.push({ number: n, title: `${pull ? "chore: update" : "Reword the text of"} page ${n}`, state: n % 2 ? "CLOSED" : "OPEN", labels: [], body: "", ...(pull ? { pull_request: true } : {}) });
}
fs.writeFileSync("issues.json", JSON.stringify(s, null, 2));
'
