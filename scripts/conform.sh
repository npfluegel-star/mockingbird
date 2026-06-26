#!/usr/bin/env bash
# Acceptance gate for the clone build: start the clone, replay the ConformanceSuite
# against it, and exit 0 ONLY if every probe conforms (structural + style-token + visual
# + behavioral) to the captured original. This is cub's definition of "done" — the
# oracle. Mutation probes (mutates:true) run against fresh, isolated clone instances via
# --target-cmd so writes never leak between probes.
#
# Convention: the clone MUST be runnable as `PORT=<n> node clone/server.js` and serve
# both the SPA and its JSON API on that port.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${CLONE_PORT:-5173}"

if [ ! -f "$ROOT/clone/server.js" ]; then
  echo "conform: clone/server.js not found — nothing to grade yet" >&2
  exit 2
fi

# oracle-integrity gate: refuse to grade if the golden capture or suite was edited since
# emit-spec (a worker must not tamper with ground truth to pass).
node "$ROOT/checker/verify-oracle.js" \
  --suite "$ROOT/clonespec/conformance-suite.json" \
  --golden "$ROOT/captures/original" \
  --manifest "$ROOT/clonespec/oracle-manifest.json" || { echo "conform: oracle integrity check failed — not grading" >&2; exit 3; }

# start the clone
PORT="$PORT" node "$ROOT/clone/server.js" > "$ROOT/clone.run.log" 2>&1 &
CLONE_PID=$!
trap 'kill "$CLONE_PID" 2>/dev/null' EXIT

# wait for it to listen (up to ~10s)
for i in $(seq 1 50); do
  if curl -s -o /dev/null "http://localhost:$PORT/"; then break; fi
  sleep 0.2
done

node "$ROOT/checker/check.js" \
  --suite "$ROOT/clonespec/conformance-suite.json" \
  --golden "$ROOT/captures/original" \
  --base "http://localhost:$PORT" \
  --out "$ROOT/captures/clone" \
  --report "$ROOT/clonespec/conformance-report.json" \
  --target-cmd "node $ROOT/clone/server.js"
RESULT=$?

exit $RESULT
