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
