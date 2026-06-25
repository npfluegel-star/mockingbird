# Plan: addressing the v1 limitations

Two honest gaps surfaced when M3/M4 landed. Both have concrete fixes that build on
machinery already present (we already recover per-selector computed styles and per-node
layout rects, and the explorer/coverage work share a backbone).

---

## 1. Visual layer is too loose (small-area regressions slip)

**Problem.** The visual layer is a single global pixel-diff with a 2% tolerance. A brand
color change on a small element (e.g. the primary button) touches ~1.8% of pixels and
passes — a real regression goes ungraded. Tightening the global threshold instead trades
that for false positives from anti-aliasing/font hinting across a full rebuild.

**Fix A — per-selector style-token layer (precise, primary).** Add a fourth conformance
layer. We already recover `selector → computed-style` for the golden capture
(`recoverStylesheet`); recover the same for the clone capture and diff per selector on a
fixed set of *visual* properties:

- exact match required: `color`, `backgroundColor`, `borderTopColor`, `borderRadius`,
  `boxShadow`, `fontWeight`, `fontFamily`, `textAlign`, `textTransform`
- ±1px tolerance: `fontSize`, `lineHeight`, `letterSpacing`, paddings, margins, `gap`

Any golden selector whose visual props differ beyond tolerance → **FAIL** with a precise
message: `.btn.btn-primary: backgroundColor want rgb(59,91,219) got rgb(192,57,43)`.
This catches the exact defect the pixel layer missed, with **zero anti-aliasing false
positives** (it compares resolved style values, not rendered pixels). The seeded-defect
test (color swap) becomes a clean catch.

**Fix B — region-aware pixel diff (localization, secondary).** Keep the global pixel
diff as a coarse "layout broke" catch, but also compute mismatch ratio *per component
region* using the bounding-box rects already in `tree.json`. Fail if any single element
region exceeds a per-region threshold, and report *which* region. This answers "where"
visually and catches localized breakage that's globally small.

**Net layering after this:** structural (shape) · style-token (exact styling) ·
region+global pixel (rendered layout) · behavioral (data/API). Style-token becomes the
sharp visual grader; pixel becomes the layout-sanity grader.

**Effort:** Fix A is small — reuse `recoverStylesheet`, add `styleTokenDiff()` to
`checker/lib/diff.js`, wire a layer into `check.js`. Fix B is medium (rect bucketing).

---

## 2. Coverage = probe coverage (unexercised surface is ungraded)

**Problem.** The graded surface is exactly the hand-written probe plan. The spec's gap
list is honest ("DELETE and successful PUT never exercised"), but honesty isn't
coverage — those paths are simply never built-against or graded.

**Fix A — the auto-explorer (primary, built as M5).** Replace the hand-written plan with
a BFS crawler that discovers states and interactions automatically and emits the probe
plan. More discovered surface → more probes → more graded behavior. (Detailed below.)

**Fix B — endpoint-completeness critic.** During capture we see *every* network call.
Cross-reference **endpoints observed in traffic** against **endpoints asserted by a
probe**. Any endpoint hit but never asserted (or any CRUD verb absent for a known
collection — e.g. a `GET`/`POST` seen on `/api/contacts` but no `DELETE`) becomes an
explicit, machine-generated coverage gap *with a suggested probe*, not a vague note.

**Fix C — safe mutation probes with state isolation.** To grade `PUT`-success and
`DELETE`, exercise mutations against a **disposable instance**: fresh server (or
transactional reset / snapshot-restore) per mutation probe so writes don't corrupt later
probes. Mutations stay gated by an **allowlist**, with a destructive-keyword **denylist**
on by default (never auto-click "Delete account"). This converts two of today's three
gaps from "not observed" into "graded".

**Fix D — coverage metrics in the report.** The conformance report gains a `coverage`
block: % of discovered routes / interactive controls / observed endpoints that are
covered by at least one probe, plus the uncovered list. Coverage becomes a number that
can regress-gate, not a footnote.

---

## Auto-explorer (M5) — design

**Goal.** From a seed URL (+ optional auth storage-state), automatically produce a
`plan.json` of replayable probes covering the app's distinct screens, states, and safe
interactions — the same format `capture.js` already consumes.

**State model.** A *state* = `(normalizedRoute, structuralSignature)` where the route has
numeric/id segments collapsed to `:id` and the signature is a hash of the DOM's
tag+class skeleton. This dedups "the same kind of page" (e.g. all contact-detail pages)
while keeping one concrete instance to probe.

**Crawl (BFS, budgeted).**
1. Seed the frontier with the start URL.
2. Pop a state; if its signature is new, **emit a probe** = the minimal step sequence
   that reaches it (prefer a direct `goto(route)`; fall back to the recorded
   click/fill/select path for interaction-only states).
3. Enumerate candidate actions on the page:
   - navigation: `a[href]`, buttons/rows that change route → **follow** (read-only).
   - filters/toggles: `select`, segmented controls → exercise to surface sub-states
     (e.g. filtered list) → record as step-sequence probes.
   - forms: fill with **safe probe data**; submit to surface validation/success states.
     Mutations gated by allowlist; destructive denylist by default.
4. Push resulting states to the frontier; dedup by signature; respect budgets
   (max states, max depth, throttle, per-origin only).
5. Stop on frontier-empty or budget; emit `plan.json` + an exploration report
   (states found, transitions, what was skipped and why — no silent truncation).

**Safety.** Read-mostly by default; per-target config for allowed mutations; throttle and
honor robots/rate-limit signals; never leave the seed origin.

**Output flows straight into the existing pipeline:** `explore → plan.json → capture
(M0) → emit-spec (M1) → cub build (M2) → conformance loop (M3/M4)`. The auto-explorer
also feeds the endpoint-completeness critic (Fix B) and coverage metrics (Fix D), so
coverage improvements compound.

**v1 scope.** Target the fixture (unauthenticated, hash-routed SPA): auto-discover the
list, detail, and form screens plus the filter and validation sub-states, and emit a
plan that reproduces (or exceeds) the hand-written `plans/fixture.json` coverage.
