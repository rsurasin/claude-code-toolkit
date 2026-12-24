#!/usr/bin/env bash
set -euo pipefail
case_dir=$(cd "$(dirname "$0")" && pwd)
node "$case_dir/../../ci/replay/build-pr.js" "$case_dir"
