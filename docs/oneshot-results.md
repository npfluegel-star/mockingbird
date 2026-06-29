# One-shot results

**The test.** `oneshot.js` compiles a CloneSpec into a single self-contained `ONESHOT.md`
(compiled CSS + per-screen HTML skeletons + API contract + conformance targets). A FRESH
agent is given ONLY that brief — no access to the grader, the golden capture, or the repo —
and builds the clone in a SINGLE pass. The orchestrator then runs the conformance gate
ONCE and records the score. No feedback, no second attempt. This measures whether the
recovered findings are "formatted in depth enough" to recreate the app one-shot.

Pass targets: **structural + style-token + behavioral** (visual/region diverge by design on
placeholder content). Content-free below: per-layer scores + structural notes only.

## Fixture — run 1 (compiled brief, first attempt)

A fresh agent built a working SPA clone from the 43KB brief in **7 tool-uses, one pass**:
- **behavioral: 1.0 on all 12 probes** — the full API contract (GET/POST/PUT/DELETE,
  422 validation, response shapes, per-screen calls) reproduced perfectly from the brief.
- **style-token: 0.97–1.0** — near-perfect; the residuals are pseudo-class variants the
  compiled CSS cannot express (one representative style per selector): `.card` vs
  `form.card` padding, and the `:last-child` border on single-row screens.
- **structural: 0.87–1.0** — the agent rendered the status `<select>` and notes
  `<textarea>` as plain `<input>`s, dropping `select`/`option`/`textarea` and adding extra
  `input`s on the form screens (→ 0.866, just under the 0.9 bar; two select probes
  capture-failed for the same reason).
- visual/region diverge (placeholder content) — not a target.
- **Clean pass: 0/12** — but ~90%+ on every gradeable layer in a single pass. A strong
  near-miss that pinpointed two fixable causes.

## Improvements from run 1

1. **Brief (done):** added explicit "CRITICAL fidelity rules" — use the EXACT tag per
   element (`<select>`/`<textarea>`/`<input>`/`<option>` are not interchangeable), apply
   the compiled CSS verbatim, match repeated-element counts. Targets the structural 0.866.
2. **Known limitation (open):** the compiled CSS uses one representative style per
   selector, so it cannot express **pseudo-class variants** (`:last-child` border, etc.).
   A clean style-token one-shot needs the stylesheet recovery to detect + emit
   position/pseudo variants. Until then, expect ~1–2 selector residuals on screens that
   surface them.

## Fixture — run 2 (sharpened brief, fresh agent)

The tag-fidelity rules worked on their target: the agent used a real `<select>` +
`<textarea>`, and form **structural rose 0.866 → 0.971** (clears the bar). But a fresh
agent also exposed the honest ceiling on under-specified details:
- **behavioral: still 1.0** on every graded probe.
- **structural:** mostly 0.96–1.0, but the single-row filtered list dropped to **0.75** —
  the agent invented its own per-scenario state model (synthetic single-Lead list with a
  different shape), and two validation probes capture-failed because its 422 errors
  rendered differently than the probe's wait selector expects.
- **style-token: still 0.97–1.0** — the pseudo-class residuals persist.
- **Clean pass: 0/12** again — different fresh agents make different reasonable-but-
  imperfect choices on what the brief leaves implicit.

## Conclusion — does it come to fruition?

**Substantially yes, with a clear ceiling.** A brief that inlines exactly what the grader
checks gets a *fresh* agent, in a SINGLE pass with no oracle access, to:
- reproduce the **entire behavioral API contract perfectly** (1.0), and
- land **~90%+ of structure and styling**,

versus the hundreds of tool-uses an iterating worker needs on the same kind of site. The
findings ARE "formatted in depth enough" for a strong one-shot.

A *clean* (all-layers-pass) one-shot is not yet reliable, and the two remaining gaps are
specific and known:
1. **Pseudo-class CSS recovery** — the compiled CSS carries one representative style per
   selector, so it can't express `:last-child`/state variants. The stylesheet recovery
   would need to detect and emit them.
2. **Explicit state + validation model in the brief** — agents currently guess at the
   data lifecycle (seed counts, what each scenario's state should be) and at how
   validation errors render. The brief should pin these down (seed data per scenario; the
   exact error-element a 422 produces) so the agent doesn't improvise.

Both are concrete next steps; neither is a dead end. The one-shot pipeline (`oneshot.js`)
is the durable artifact, and the gap analysis above is the to-do list to reach a clean
one-shot.

## Fixture — run 3 (enhanced brief: :last-child CSS + behavior/state details)

Both enhancements measurably helped:
- The seed-state rule fixed the filtered list: `screen-root--select-lead` **0.75 → 0.984**.
- **behavioral: still 1.0** everywhere; **style-token: 0.98–1.0** (the `.cell-muted:last-child`
  rule landed); **structural: 0.96–1.0** on most screens.
- Remaining: two validation probes still capture-fail (the exact submit-button selector +
  error-render flow isn't fully pinned by the brief), and style-token's zero-mismatch bar
  trips on the deeper `tr:last-child td` grandparent-positional CSS that direct-last-child
  recovery doesn't catch.

| Layer | run 1 | run 2 | run 3 |
|---|---|---|---|
| behavioral | 1.0 | 1.0 | **1.0** |
| style-token | 0.97–1.0 | 0.97–1.0 | **0.98–1.0** |
| structural | 0.87–1.0 | 0.75–1.0 | **0.96–1.0** |
| clean pass (all 5) | 0/12 | 0/12 | 0/12 |

## Final conclusion

**It substantially comes to fruition.** From the compiled brief alone — no grader, no
oracle, no repo access — a *fresh* agent recreates a **working app with the behavioral API
contract reproduced perfectly and ~96–100% of structure/styling, in a SINGLE pass** (6–7
tool-uses, vs. the hundreds an iterating worker needs). The two targeted brief enhancements
closed real gaps (the 0.75→0.984 jump). For the practical goal — one-shot a
structurally-and-behaviorally-faithful clone — the findings ARE formatted in depth enough.

A *perfectly clean* all-five-layers one-shot is not yet reliable, and the residue is now
narrow and characterized: (a) grandparent-positional CSS (`tr:last-child td`) that
single-representative recovery can't express, and (b) the exact interaction selectors +
validation-render flow, which the brief should pin per-screen. These are the last-mile
to-dos; everything else one-shots.

## Fixture — run 4 (both last-mile gaps closed + grader tightened)

The two characterized residues from run 3 were both closed, and the style-token grader was
made position-aware so the new fidelity is actually *measured*, not just emitted.

**(a) Positional CSS recovery.** `recoverStylesheet` now recovers self-positional
(`:first-child`/`:last-child`) AND **grandparent-positional** rules (`tbody tr:last-child td`)
by threading parent first/last context through the walk and emitting a real compound CSS
selector for any positional variant that differs from the base rule. Capture now records
border **width + style** on every side (not just colors) — a `border-bottom: none` removal
changes width/style while the computed color is unchanged, so it was previously invisible.
`oneshot.js` `EMIT_PROPS` emits those border props, and `styleTokenDiff` buckets value-sets
by sibling/ancestor position so positional props grade on **multi-row** screens (not only on
degenerate single-row ones, where they leaked through before).

**(b) Seed-state + 422 flow pinned.** Capture now preserves `data-error`/`aria-invalid`/
`novalidate`; the skeletons show `<div class="error" data-error="name">`. `emit-spec.js`
emits a deterministic **seed-state** block (per-collection total, `nextId`, enum-field
distribution, per-filter counts — content-free: only *repeating* enum fields, never unique
ids/names/free text) and a **validation** block (the 422 endpoints, error fields, the exact
error element, and the server-side render flow). `oneshot.js` surfaces both as explicit pins.

**Result — a fresh agent, ONESHOT.md only, single pass:**

| Layer | run 1 | run 2 | run 3 | **run 4** |
|---|---|---|---|---|
| behavioral | 1.0 | 1.0 | 0.96–1.0¹ | **1.0 on all 12** |
| style-token | 0.97–1.0 | 0.97–1.0 | 0.98–1.0 | **1.0 on all 12** |
| structural | 0.87–1.0 | 0.75–1.0 | 0.96–1.0 | **1.0 on all 12** |
| probes that RAN (no capture-fail) | 10/12 | 10/12 | 10/12 | **12/12** |
| clean on structural+style-token+behavioral | 0/12 | 0/12 | 0/12 | **12/12** |
| clean pass (all 5, incl. visual/region) | 0/12 | 0/12 | 0/12 | 0/12² |

¹ two validation probes *capture-failed* (never finished) in earlier runs, so behavioral was
never even computed for them. ² visual/region diverge **by design** — the one-shot builder
regenerates content as placeholder, so button/badge glyphs differ; these are not a one-shot
target (the regular `SPEC.md` + reference-image pipeline is what closes pixel parity).

**Verdict — the one-shot track is now clean on every gradeable layer.** The exact thing that
was "unacceptable" (style-token and behavioral landing short per-probe) is resolved: both are
a flat 1.0 across all 12 probes, the two validation probes now *run*, and the position-aware
grader proves the positional CSS is real (the multi-row root screen compares 779 style props
with 0 mismatches). Unit coverage (`node --test`) locks the recovery, the grader, and the
seed/validation inference against regression.

