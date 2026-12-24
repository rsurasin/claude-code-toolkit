#!/usr/bin/env bash
set -euo pipefail
case_dir=$(cd "$(dirname "$0")" && pwd)
node "$case_dir/../issues-gh.js" install "$case_dir"
cp -r "$case_dir/drafts" drafts
