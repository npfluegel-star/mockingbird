#!/usr/bin/env bash
# Backend conformance gate: replay the recorded api-suite against a candidate backend and
# grade how much observed behavior it reproduces. Mirrors scripts/conform.sh but for the API.
#
#   SPEC=clonespec scripts/api-conform.sh "node $PWD/clone-api/server.js"   # isolated candidate
#   SPEC=clonespec CANDIDATE_BASE=http://localhost:5300 scripts/api-conform.sh
#
# exit 0 ⇔ the candidate reproduces ALL observed backend behavior (score 1.0).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SPEC="${SPEC:-$ROOT/clonespec}"
TARGET_CMD="${1:-}"

if [ -n "$TARGET_CMD" ]; then
  node "$ROOT/checker/api-check.js" --spec "$SPEC" --target-cmd "$TARGET_CMD"
elif [ -n "${CANDIDATE_BASE:-}" ]; then
  node "$ROOT/checker/api-check.js" --spec "$SPEC" --base "$CANDIDATE_BASE"
else
  echo "usage: SPEC=<dir> scripts/api-conform.sh '<candidate start cmd>'   (or set CANDIDATE_BASE)"
  exit 2
fi
