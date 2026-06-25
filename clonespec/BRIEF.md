# GOAL
Build a working clone of the `fixture-contacts` app into `clone/`, recovered purely by
observing the original from the outside. The clone MUST be runnable as
`PORT=<n> node clone/server.js` and serve BOTH the SPA and its JSON API on that port.

Full spec: `clonespec/SPEC.md` (data model, API contract, screens, design tokens).
Recovered stylesheet: `clonespec/stylesheet.json`. Component trees: `clonespec/trees/`.
Reference screenshots: `clonespec/reference/`.

# ACCEPTANCE
`bash scripts/conform.sh` exits 0 — every conformance probe matches the captured
original on structural + pixel-visual + behavioral layers. It fails (exit 1/2) until
the clone is faithful. Iterate against its fix-tasks.
