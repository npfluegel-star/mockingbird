#!/usr/bin/env bash
# Generic per-site conform gate for campaign runs (Runs 4+). The clone regenerates
# placeholder content (IP-clean), so the VISUAL layer is expected to diverge on content
# sites — structural + style-token + behavioral are the faithfulness signal.
#
#   SITE_DIR=/path/to/scratch/site bash scripts/site-conform.sh [port]
# Expects $SITE_DIR/{clonespec, captures/<label>, clone/server.js}.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
: "${SITE_DIR:?set SITE_DIR to the site scratch dir}"
PORT="${1:-${CLONE_PORT:-5320}}"
GOLDEN="${GOLDEN_DIR:-$(ls -d "$SITE_DIR"/captures/*/ 2>/dev/null | grep -v '/clone/' | head -1)}"

[ -f "$SITE_DIR/clone/server.js" ] || { echo "site-conform: $SITE_DIR/clone/server.js not found"; exit 2; }
[ -n "$GOLDEN" ] || { echo "site-conform: no golden capture under $SITE_DIR/captures"; exit 2; }

# oracle-integrity gate (refuse to grade against an edited oracle)
node "$ROOT/checker/verify-oracle.js" \
  --suite "$SITE_DIR/clonespec/conformance-suite.json" \
  --golden "$GOLDEN" \
  --manifest "$SITE_DIR/clonespec/oracle-manifest.json" || { echo "site-conform: oracle integrity failed"; exit 3; }

PORT="$PORT" node "$SITE_DIR/clone/server.js" > "$SITE_DIR/clone.run.log" 2>&1 &
PID=$!; trap 'kill "$PID" 2>/dev/null' EXIT
for i in $(seq 1 60); do curl -s -o /dev/null "http://localhost:$PORT/" && break; sleep 0.2; done

node "$ROOT/checker/check.js" \
  --suite "$SITE_DIR/clonespec/conformance-suite.json" \
  --golden "$GOLDEN" \
  --base "http://localhost:$PORT" \
  --out "$SITE_DIR/captures/clone" \
  --report "$SITE_DIR/clonespec/conformance-report.json" \
  --visual-tolerance "${VISUAL_TOL:-0.5}" \
  --region-threshold "${REGION_TOL:-0.95}"
exit $?
