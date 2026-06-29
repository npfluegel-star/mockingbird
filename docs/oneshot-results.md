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

## Takeaway

The one-shot thesis substantially holds: a brief that inlines exactly what the grader
checks gets a fresh agent to **behavioral-perfect and ~90%+ structural/style in a single
pass** — vs. the iterating worker's hundreds of tool-uses on the same kind of site. A
*clean* one-shot needs (1) the tag-fidelity emphasis (added) and (2) pseudo-class CSS
recovery (the remaining gap).
