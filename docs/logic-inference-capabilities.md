# Logic-inference / verification — honest capabilities

This replaces every earlier "verification is trustworthy (≈1.0)" / "aggression is free" / "recall N" claim.
Those were inflated by a circular self-built oracle, laundering metrics, accuracy computed over ruled-only
cases, and n=1. See `docs/audit-logic-inference.md` for the ~65-issue teardown that drove this rewrite.

## What it actually is (the bounded claim)
> A live prober that **adjudicates a fixed 7-type catalog of single-field CRUD invariants** predicted by
> heuristics/an LLM. It demonstrates **existence-level** agreement with an adjudicated ground-truth key on
> **owned** instances. It does **not** discover unpredicted behavior, does **not** recover rule
> *content/values/formulas*, and does **not** reach pricing / permissions / multi-entity workflow /
> temporal / idempotency logic.

The 7 probe types: `ignored-input`, `uniqueness`, `not-returned`, `transform`, `illegal-transition`,
`delete-guard`, `rejected-value`. Everything else is **out of scope** and unreachable by this instrument.

## Fundamental limits (cannot be engineered away — bound the claim, don't beat them)
- **Adjudicates, doesn't discover.** Only *predicted* candidates are ever probed; recall is a property of
  the predictor, not evidence of recovery. "Outside-in inference" = guess-adjudication.
- **Existence, not content.** Confirms *that* a field is server-controlled / hashed / capped — never the
  hash algorithm, the cap value, or the formula. `transform` only fires when the stored value visibly
  *derives* from the input; a value that merely differs (server-set vs hashed) is honestly inconclusive.
- **Mechanism ambiguity.** Black-box, `ignored-input`/`computed`/`server-set`/`transform` on one field are
  often indistinguishable. The headline is **mechanism-exact**; a *labeled* coarse "server-controlled"
  view is reported alongside, never as the headline.
- **Recall is confounded** by target-conventionality × predictor priors — never a single "system recall".
- **Owned instances only** for the verify mode (it writes); third-party probing is read-only/bounded.

## Measured numbers (frozen spec `rigor-1.0`, content-hashed inputs, k trials with CIs)

### Oracle — SELF-TEST only (the oracle is self-authored → circular; NOT a capability score)
`node cloner/rigor-bench.js --k 10` (heuristic predictor): confirm-precision **1.0**, recallProbeable
**0.857**, recallAll **0.80**, coverage **0.923**, inconclusive-rate **0.077**, false-confirmations **0**.
This only shows the prober re-detects logic the same author planted. It is a regression check, not evidence.

### PocketBase `users` — OWNED real target, 2-reader adjudicated ground truth, fixed prober, k=5
- **Ground truth**: 2 independent readers, inter-rater agreement **0.70**; 14 behaviors agreed, **6 disputed**
  (surfaced for resolution, NOT trusted) — e.g. `transform/email`, `rejected-value/username`.
- **confirm-precision 0.73** (of confirmed verdicts, how many map to the agreed key) — a **lower bound**:
  the 3 "false-confirms" (`not-returned/passwordConfirm`, `rejected-value/email|username`) are ground-truth
  *gaps on disputed items*, not clear fabrications. 0 mechanism-mislabels, 0 false-refutations.
- **coverage 0.52** — nearly half the predictions are honestly **inconclusive** (black-box unreachable);
  this is the real ceiling, reported first-class, not hidden.
- **recallAll 0.93** against the adjudicated key.

## The honest bottom line
Verification is **useful but not a perfect gate**: on an owned real system with adjudicated ground truth it
adjudicates existence-level invariants at ~0.7–1.0 confirm-precision with ~half the predictions honestly
inconclusive. It earns real credit on *confirmations*, it caught every fabrication under mechanism-exact
scoring on the oracle, and it now has known, bounded residual holes (min-length caps, format-vs-cap on
some fields, mechanism ambiguity) documented rather than papered over.

## Reproduce
- `node cloner/rigor-bench.js --k 10` — oracle self-test with CIs + input digests.
- `node --test` — full suite incl. `test/adversarial-oracle.test.js` (prober correctness) and
  `test/metrics-honesty.test.js` (each inflation channel closed).
- External re-baseline: stand up an owned instance, supply a `samples.json`, adjudicate ≥2 reader keys via
  `cloner/lib/adjudicate.js`, run `cloner/external-validity.js` under `cloner/lib/trials.js`.
