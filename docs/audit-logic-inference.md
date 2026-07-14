# Audit — logic-inference / verification subsystem

Consolidated from three independent adversarial audits (prober correctness, metric inflation,
methodology/ground-truth/framing). **~65 issues.** Each is classified **FIXABLE** (code bug),
**RIGOR-GAP** (methodology fixable with more work), or **FUNDAMENTAL-LIMIT** (cannot be fixed — the
claim must be bounded to match reality). This document is the source of truth for the D2–D5 rebuild.

## The honest bounded claim (what the audits converge on)
> A live prober that **adjudicates a fixed 7-type catalog of single-field CRUD invariants** predicted
> by heuristics/an LLM. It demonstrates **existence-level** agreement with a ground-truth key on
> **owned** instances. It does **not** discover unpredicted behavior, does **not** recover rule
> *content/values/formulas*, and does **not** reach pricing / permissions / multi-entity workflow /
> temporal / idempotency logic. Recall is a joint property of target-conventionality × predictor
> priors, not a system capability number. All prior numbers were n=1.

---

## A. Prober correctness bugs (`cloner/lib/prober.js`, `verify.js`) — mostly FIXABLE

| id | location | failure | wrong verdict | sev | fix |
|----|----------|---------|---------------|-----|-----|
| C1 | body reads (`c.body[target]`, `c.body.id`) | API wraps record `{data:{…}}`/`{record:{…}}` → every field `undefined`, id `null` | mass false-CONFIRM (undefined→confirm) + mass INCONCLUSIVE | HIGH | unwrap single-key envelope; id under `id\|_id\|uuid\|pk`; GET-after-create |
| C2 | `r.json().catch(()=>({}))` | 201 with empty/`text` body → `body={}` | false-CONFIRM on undefined-means-true probes | HIGH | distinguish "absent in populated record" vs "no body"; GET the record |
| C3 | `put(id,{[t]:to})` | full-replace PUT rejects missing-required → 4xx | illegal-transition false-CONFIRM | HIGH | PATCH or merge full record; require legal-transition control to succeed |
| C4 | `driveTo` | assumes enum-declaration order = legal transition order; ignores step failures | can't reach state → inconclusive / wrong-state delete | MED | check each step status; verify final state; try alternates |
| C5 | `synthValidSample`/`sampleValue` | required url/date/uuid/fk → literal `"sample"`/`1` → 422 | whole-resource silent INCONCLUSIVE | HIGH | type-aware sampling; if underivable → mark unprobeable (distinct signal) |
| C6 | `dedupeCandidates` key | key omits `value`/`from` → variants collapse | silent coverage loss (wrong bound tested) | MED | include `value`,`from` in key |
| C7 | `freshBody` | string-only, pattern-unsafe mutation; misses numeric/`sku`/`code` unique fields | invalid-body inconclusive; uniqueness misattribution | MED | vary all non-target unique fields type-appropriately, pattern-preserving |
| I1 | ignored-input sentinel | `enum[last]` may equal server's forced value | false-REFUTE | MED | sentinel ≠ observed plain-create value |
| I2 | ignored-input `got===undefined→confirm` | honored-but-not-echoed field (password) | false-CONFIRM | MED | confirm only on stored-value-differs, never on absence |
| I3 | ignored-input sentinel `ZZSENTINELZZ` | fails format validation on email/url fields → 422 | systematic INCONCLUSIVE | MED | format-valid distinctive sentinel per type |
| U1 | uniqueness attribution | rejection caused by an unvaried *other* unique field | false-CONFIRM | HIGH | control: re-test target VARIED (others fixed) → must succeed |
| U2 | uniqueness 400/422 confirm-net | unrelated validation 4xx read as duplicate | false-CONFIRM | MED | restrict to 409 or field-named 422; ensure #1/#2 differ only in target |
| N1 | not-returned optional field never sent | absent because unset, not because hidden | false-CONFIRM | HIGH | force-set target on create, then assert absent |
| T1 | transform non-scalar echo | `String(obj)`!=input → "transform" | false-CONFIRM | LOW-MED | only compare scalars; else inconclusive |
| T2 | transform enum target | distinctive input not a valid enum → 422 | INCONCLUSIVE | LOW | skip transform for enums (or test casing on a valid member) |
| IT1 | illegal-transition any-4xx=confirm | 404/405/400-missing-field counted as illegality | false-CONFIRM | HIGH | require legal control; confirm only transition-semantic 409/422 |
| IT2 | default `to=last enum` | arbitrary/legal edge tested | mislabeled | MED | require explicit `to` or a known-illegal edge |
| D1 | delete-guard no control | always-blocked DELETE (405/401/404) → "guard" | false-CONFIRM | HIGH | control record must delete from unguarded state |
| D2 | delete-guard unverified state | driveTo failed → delete from unguarded state | false-REFUTE | HIGH | GET+assert `whenField==whenValue` before delete; else inconclusive |
| D3 | default `whenField="status"` | resource has no status → degenerate create+delete | feeds D1 | MED | require whenField; inconclusive if not a real field |
| RV1 | rejected-value `isNum` from sample | optional-number absent → sends 2000-char string into numeric field | false-CONFIRM (type error) | MED-HIGH | type from contract, never infer from absent sample |
| RV2 | rejected-value control value=1 | below-min control fails | INCONCLUSIVE (misses cap) | MED | control value inside the plausible valid range |
| RV3 | rejected-value confirm set `[400,422]` | 413/500 on huge value → "accepted" | false-REFUTE | MED | any non-auth/route 4xx = rejection |
| RV-fmt | rejected-value on format field | 2000-char string fails *format*, not a cap | false-CONFIRM | HIGH | differential: format-VALID but magnitude-excessive value |
| RV-min | rejected-value only tests upper | misses min-length rules | false-REFUTE | MED | test min AND max |

## B. Metric-inflation bugs (`external-eval.js`, `logic-oracle-bench.js`, `logic-benchmark.js`) — FIXABLE/RIGOR

| id | location | inflation | sev | fix |
|----|----------|-----------|-----|-----|
| M-FAM | `external-eval FAM` | collapses ignored-input/forced/computed/server-set/**transform** → one class; launders mechanism errors (predict transform, truth computed → credited) | HIGH | mechanism-exact headline; FAM only as labeled "mechanism-blind" secondary |
| M-prec | `external-eval` precision | predictions NOT deduped → FAM-duplicate preds each count; enumerate exploits it | HIGH | dedupe preds by key; precision = confirmed AND matches-truth; 1:1 matching |
| M-key | `keyOf` Map last-write-wins | co-located truths shadowed → recall capped, false-confirms masked | MED | key → list of entries |
| M-acc | `proberAccuracy` over ruled-only | inconclusive silently inflates (abstain-on-hard → high acc) | HIGH | coverage + inconclusiveRate first-class; coverage-penalized score |
| M-blend | `proberAccuracy` blended | refute-heavy target scores 1.0 on trivial true-refutes | HIGH | decompose confirm-precision vs refute-precision; balanced acc |
| M-fcr | `falseConfirmationRate` vs FAM-truth | FAM widens truth → fewer false-confirms | MED | compute vs mechanism-exact truth |
| M-probe | `recallProbeable` denom | hand-authored `un-probeable` tag; instrument limit as target ceiling | MED-HIGH | headline `recallAll`; derive probeability EMPIRICALLY; label recallProbeable |
| B1 | `logic-oracle-bench precision` | = confirmed/testable — never checks truth (measures prober leniency) | HIGH | numerator = confirmed AND matchesOracleBehavior |
| B2 | `testable=confirmed+refuted` | inconclusive excluded from precision AND fabrication → free hiding place | HIGH | inconclusiveRate headline; unresolved denominator |
| B4 | precision counts raw confirmed | near-dup confirmable preds inflate precision vs distinct behaviors | MED | precision over distinct behaviors |
| B5/C5 | `avg` macro-average | small resources/twins dominate; rates avg'd while sums raw | MED | micro-average (pooled counts) primary |
| B6 | `oracleTruth()` default | prints ≈1.0 self-consistency indistinguishable from a result | MED | stamp SELF-CONSISTENCY CHECK |
| C1-bench | `logic-benchmark` metric swap | strict precision dismissed; `fabricationRate` elevated as "honest precision-analog" → excuses low precision | HIGH | strict precision primary; fabricationRate only supplementary |
| C2-bench | LLM-judge matches | subjective, n=1, no injectivity → multiplicity inflates either direction | HIGH | 1:1 bipartite; deterministic matcher where possible |
| D1-voc | predictor vs key vocabulary | `illegal-transition`≠`transition`, `delete-guard`≠`guard`, `not-returned` unmatched → correct preds scored as miss; LLM-vs-heuristic decided by vocabulary | HIGH | one shared vocabulary + synonym map, round-trip validated |
| E1 | `enumerate-predictor` | emits ignored-input+transform per field → both FAM-match one truth → systematic precision inflation | HIGH | dedupe by key + truth-grounded precision (then re-evaluate "aggression wins") |
| F2 | 3 files, 3 "precision"s | judge-matched/prober-confirmed/FAM-matched all named "precision" — pick-the-highest | MED | rename each; add one canonical mechanism-exact truth-grounded precision |
| F3 | "precision 1.0 after verify" | trivially true (confirmed-only); measures prober not model | MED | always report raw pre-verify precision beside it |
| F4 | probe non-independence | oracle state mutated across probes; order-dependent, single ordering | MED | fresh instance per pass; assert independence |

## C. Methodology / ground-truth / reproducibility — RIGOR-GAP (fix via D4) unless noted

| id | issue | class | fix/bound |
|----|-------|-------|-----------|
| G1 | ground truth = ONE unaudited LLM read; scores inference AND prober against one generation | RIGOR | ≥2 blind readers + adjudication + inter-rater agreement; unresolved = "unknown" |
| G2 | key demonstrably wrong (passwordConfirm) yet counted vs prober | RIGOR | adjudicate observation-vs-key BEFORE scoring; re-derive numbers |
| G3 | docs ≠ implementation (measures doc-conformance) | FUND | frame as "agreement with a docs-derived key," not "recovered true behavior" |
| P1 | scoring rule reshaped after seeing failure ("v2 control fix") | RIGOR | freeze+version+hash spec before any target; post-hoc changes = separate exploratory result |
| P2 | mid-run harness hot-patch (VALID_SAMPLES bug); self-attested ordering | RIGOR | abort-restart on harness bugs; content-hash + timestamp predictions/key separately |
| R1 | n=1 (2 targets, 1 run each, denom 13/12; CI ≈ 0.55–0.98) | RIGOR | k trials + ≥5 targets + mean±95% CI |
| R2 | non-reproducible (HOME paths, public mutating API, unseeded LLM, prose results) | RIGOR | pin inputs by hash; owned frozen instances; seed/log LLM; machine-checkable output + one-command replay |
| S1 | confirming needs a valid sample = the hidden knowledge being tested | RIGOR | derive sample from recovered contract only; else unprobeable (no injected knowledge) |

## D. Fundamental limits — CANNOT fix; bound the claim (drives D5)

| id | limit | honest bound |
|----|-------|--------------|
| L1 | oracle self-built by same author as prober+taxonomy → oracle recall≈1.0 tautological | oracle numbers are an implementation SELF-TEST, never a capability metric |
| L2 | pipeline ADJUDICATES guesses, cannot DISCOVER; recall = predictor's property | "verifies predicted behaviors," never "discovers/recovers hidden behavior" |
| L3 | 7 probe types = single-field single-request CRUD invariants | pricing/discount, permissions/authz, multi-entity workflows, rate limits, temporal, idempotency, pagination/filter semantics, side-effects, cross-field, unknown-formula computeds are OUT OF SCOPE — list them |
| L4 | confirms EXISTENCE not CONTENT (sha256 vs bcrypt; cap=1000 vs 500; lowercase vs trim) | "existence verified; value/rule/threshold NOT recovered" |
| L5 | computed only "recovered" if formula is a world-knowledge default | detectable, not value-recoverable unless conventional |
| L6 | enum-order = transition-order shared assumption | only strictly-linear lifecycles validated; non-linear workflows unproven |
| L7 | recall confounded by target-conventionality × predictor priors | never report a single recall as "the system's recall"; stratify by class |
| L8 | "nothing false shipped" hides false negatives (missing guards/uniqueness) | report completeness bound: "N of M known behaviors captured; unpredicted not enforced" |
| L9 | verify-scaffold "ENFORCED" wording hides documented-vs-enforced split | headline the enforced-vs-documented split explicitly |

---

*Next: D2 fixes the A-block bugs (TDD vs `test/adversarial-oracle.test.js`); D3 fixes the B-block;
D4 closes the C-block; D5 bounds the D-block in the claims + purges inflated memory.*
