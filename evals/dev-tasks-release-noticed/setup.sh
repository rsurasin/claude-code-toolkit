#!/usr/bin/env bash
set -euo pipefail
case_dir=$(cd "$(dirname "$0")" && pwd)
node "$case_dir/../../ci/replay/build-shop.js" "$case_dir"
# The shop's gh knows one open PR. This one knows two that merged.
install -m 755 "$case_dir/gh.sh" bin/gh
