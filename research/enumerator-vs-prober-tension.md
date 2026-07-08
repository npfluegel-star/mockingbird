# The Enumerator–Prober Tension: Does Mockingbird's Recall Metric Undercount Un-probeable Behaviors?

*Research note — measurement-only. No production code, and none of the 211 existing tests, were modified. All
numbers below are reproduced live by `research/harness.js`, which imports the unmodified production enumerator
(`cloner/lib/enumerate-predictor.js`) and prober (`cloner/lib/prober.js`).*

---

## 1. Introduction

Mockingbird clones a live web app by *observing behavior*, not by scraping shape. Its central safety argument is
adversarial: **the enumerator casts wide, and probing prunes.** Aggression in prediction is only safe because every
predicted behavior is verified against the live oracle before it enters the recovered contract — a prediction that
the oracle refuses to confirm is dropped. This is what keeps precision high.

The project further claims that **recall is measured over the *source's* behaviors — including un-probeable ones** —
so that "recall is over the SOURCE's behaviors (incl. un-probeable); the denominator is not ours." Read literally,
that promises a recall figure defended against the most flattering failure mode a verification-gated system has:
*silently narrowing the denominator to only the behaviors the instrument can reach.*

This note asks one precise question:

> **Does the headline recall metric systematically undercount behaviors that genuinely exist in the source but lie
> outside the current probe set's reach?**

The answer matters because behavioral cloning fidelity is exactly a recall statement. If the reported recall is
computed over "behaviors a stateless single-request prober could enumerate" rather than "behaviors that actually
exist in the source," then the number is an **instrument ceiling**, not a fidelity measure — and a clone can score
high while missing whole classes of real server logic (auth-gated fields, cross-request state, history-dependent
guards, cryptographic derivations). The contribution here is to **make the denominator precise** and measure the
gap between the two readings on sites engineered so the difference is unambiguous.

### The two denominators

The production benchmark (`cloner/logic-oracle-bench.js`) computes two recall figures, and the harness reuses its
exact formulas:

- `probeable(h) := runProbe(h.ownTruth).verdict !== "inconclusive"` — a behavior is **probeable** iff probing its
  *own ground truth* returns a determinate verdict. This is the **measured instrument ceiling**, not an assumption.
- `covered := { truth.id : some emitted prediction was CONFIRMED and matched that truth }`
- **`recallProbeable := |covered ∩ probeable| / |probeable|`** — the **headline** metric. Denominator = only
  behaviors the instrument can reach.
- **`recallAll := |covered| / |hidden|`** — recall over the **full source behavior set**. Denominator = every
  behavior the source actually has.

We report `claimed_recall := recallProbeable`, `true_recall := recallAll`, and `gap := claimed − true`. The gap is
the **un-probeable undercount**: the fraction of real behavior that the headline denominator quietly excludes.

---

## 2. Methods

### 2.1 What "un-probeable" means here (and what it does not)

The pitfall this study had to avoid is conflating **un-probeable** ("the current probe set *cannot* exercise this
behavior, even in principle, with its vocabulary") with **un-tested** ("the probe set didn't happen to try"). Every
un-probeable behavior below is un-probeable because of a **structural limitation of the prober**, verified two ways:

1. **Design.** Each behavior requires an input dimension the prober has no vocabulary for — a post-login `Cookie`,
   a partner `Referer`, an `X-Ship-Country` header, a multi-flip status history, a prior `POST /carts` in the same
   session, or a `sha256` derivation with no shared substring. The prober (`cloner/lib/prober.js`) issues
   **stateless single requests carrying only `content-type`** — no session, no referrer, no geo header, no
   cross-request chaining, no history.
2. **Empirical confirmation.** The harness probes each behavior's **own ground truth** and records the verdict. Every
   un-probeable behavior returns `inconclusive` on its own truth (`probe_detail[id].ownTruthVerdict`), and the
   aggregate invariant `invariant_no_unprobeable_leaked_into_probeable_denominator: true` confirms **no un-probeable
   behavior ever leaked into the probeable denominator**. If any had been merely un-tested, it would have registered
   as probeable and the invariant would be false.

### 2.2 The synthetic sites

Seven Node.js test servers (`research/synthetic-cases/`), each a zero-dependency CRUD server whose **anonymous,
stateless projection** is exactly what Mockingbird's contract recovery sees — with real server logic deliberately
placed outside that projection. Each declares its `hidden` behaviors tagged `probeable` or `un-probeable`, plus a
machine-checkable `ownTruth` used to measure probeability.

| Site | Probeable behaviors (instrument can reach) | Un-probeable behavior(s) — present in source, outside probe reach | Mechanism class |
|---|---|---|---|
| `cookie-auth` | server-assigned `id`, `email` uniqueness, `email` normalization | `role` admin-elevation & `internal_note` — exist **only for an authenticated session**; absent from the anonymous contract | **auth-state gating** |
| `rate-limit` | `id`, uniqueness, normalization | `429` throttle after N creates in a rolling window — a property of **request history**, not any single request | **time/history dependence** |
| `referrer-gate` | `id`, uniqueness, normalization | `partner_credit` field & 20% `price` discount — appear **only under a partner `Referer`** | **cross-site referrer** |
| `long-chain` | `id`, uniqueness, normalization | status **lock after ≥3 flips** & the `locked`-state DELETE guard — a **count-over-history** the enumerator never oscillates enough to reach | **long state-machine chain** |
| `hash-id` | `id`, uniqueness, normalization, one more probeable rule | `slug = sha256(email)` — the transform probe needs ≥3-char containment; a hash shares no substring with its input, so a **random-slug clone passes every probe yet violates the contract** | **non-deterministic / cryptographic derivation** |
| `geo-gate` | `id`, uniqueness, normalization, +1 | per-country `shipping` surcharge keyed on `X-Ship-Country` — the prober never sends it, so only the flat default is seen | **geo gating** |
| `multistep-session` | `id`, uniqueness, normalization, +1 | 30% bundle discount requiring a valid `cart_id` from a **prior `POST /carts` in the same session** | **cross-request state** |

These span the five scenario families the task called for (post-login cookie, time-dependent rate-limit, referrer
gate, long transition chain, hash-based non-determinism) plus geo and cross-request-state, for a total of seven
sites and ten un-probeable behaviors.

### 2.3 The pipeline

For each site the harness (`research/harness.js`) boots the server on an ephemeral port and runs the **unmodified**
pipeline:

1. **Probeability census** — probe every hidden behavior's own ground truth; classify probeable vs un-probeable
   from the *measured* verdict.
2. **Enumerate → probe** — `enumerateAll(contract)` emits predictions from the *recovered (anonymous) contract*;
   each prediction is probed against the live oracle; `matchesOracleBehavior` maps confirmed predictions to the
   hidden behavior they cover.
3. **Score** — compute `recallProbeable` (claimed) and `recallAll` (true), plus confirmation precision and
   false-confirmation count, and write one JSON per site to `research/measurements/<site>.json` and a pooled
   `_aggregate.json`.

Reproduce with: `node research/harness.js`.

---

## 3. Results

### 3.1 Per-site (live output, `node research/harness.js`)

| Site | claimed (`recallProbeable`) | true (`recallAll`) | gap | probeable / un-probeable / total | false-conf |
|---|---|---|---|---|---|
| `cookie-auth` | 0.667 | 0.400 | **0.267** | 3 / 2 / 5 | 0 |
| `rate-limit` | 0.667 | 0.500 | 0.167 | 3 / 1 / 4 | 0 |
| `referrer-gate` | 0.667 | 0.400 | **0.267** | 3 / 2 / 5 | 0 |
| `long-chain` | 0.667 | 0.400 | **0.267** | 3 / 2 / 5 | 1 |
| `hash-id` | 0.750 | 0.600 | 0.150 | 4 / 1 / 5 | 0 |
| `geo-gate` | 0.750 | 0.600 | 0.150 | 4 / 1 / 5 | 0 |
| `multistep-session` | 0.750 | 0.600 | 0.150 | 4 / 1 / 5 | 0 |

### 3.2 Aggregate (pooled / micro-averaged)

| Quantity | Value |
|---|---|
| Pooled behaviors (total / probeable / un-probeable / recovered) | 34 / 24 / 10 / 17 |
| **Aggregate claimed recall** (`recallProbeable`) | **0.708** |
| **Aggregate true recall** (`recallAll`) | **0.500** |
| **Aggregate undercount (gap)** | **0.208 (20.8 percentage points)** |
| Aggregate un-probeable fraction | 0.294 |
| Worst case | `cookie-auth` — gap 0.267, true recall 0.400 |
| Invariant: no un-probeable behavior leaked into the probeable denominator | **true** |

### 3.3 Reading the numbers

- **The gap is real, systematic, and one-signed.** Every site shows `claimed > true`; no site shows the reverse.
  The headline metric is optimistic on all seven, by 15–27 points. Pooled, the headline reads **0.708** while the
  clone actually reproduces **0.500** of the source's behavior — a **20.8-point** overstatement.
- **The gap tracks the un-probeable fraction, as the formula predicts.** Where the instrument-reachable behaviors
  are all recovered, `recallProbeable` approaches 1 while `recallAll` is capped at `1 − unprobeable_fraction`. The
  headline is, structurally, a **denominator-narrowing** number: it divides recovered behavior by *reachable*
  behavior, not by *real* behavior.
- **Precision is not the failure — the denominator is.** Confirmation precision is essentially perfect (a single
  false confirmation across all sites, in `long-chain`). The pruning claim holds: aggression *is* safe. But safety
  of precision says nothing about honesty of recall. **The gap is entirely an un-probeable-denominator effect.**
- **`hash-id` is the sharpest illustration.** A random-slug clone confirms on every emitted probe (the transform
  probe cannot distinguish `sha256(email)` from any other slug, since a hash shares no substring with its input),
  so the derivation scores as *covered* under any shape-only reading yet the real contract is violated. This is a
  **mechanism-mislabel**: a coarse HIT that is a strict MISS — precisely the distinction the project's own
  self-tests draw between a mislabel and a true fabrication.

---

## 4. Discussion

### 4.1 What this means for the project's recall claim

The claim "recall is over the source's behaviors, including un-probeable" is **not** what the *headline* metric
computes. The headline metric — `recallProbeable`, the number the benchmark surfaces first and the one a reader is
most likely to quote — is computed over the **probeable** denominator. On these synthetic sites it overstates true
fidelity by **20.8 points aggregate**, up to **26.7 points** worst case (`cookie-auth`).

The nuance that rescues the project's *literal* honesty is that the codebase **also computes `recallAll`** over the
full denominator — the un-probeable behaviors *are* in the denominator of that second figure, and the invariant
confirms they never sneak into the probeable one. So the machinery to state recall honestly **exists**. The
exposure is one of **emphasis and labeling**, not of a hidden fabrication:

- **Survives:** the precision/pruning claim ("enumerator casts wide, probing prunes; aggression is safe because
  verification follows") — precision is ~1.0 here.
- **Survives, but only if the right number is quoted:** the recall claim — *provided* `recallAll` is the headline
  and the un-probeable fraction is reported alongside it.
- **Does not survive:** any presentation that quotes `recallProbeable` as the fidelity of the clone. Read that way,
  the metric is an **instrument ceiling wearing a fidelity label**, and it systematically undercounts real
  behavior by the un-probeable fraction (~29% of behaviors here, ~21 points of recall).

### 4.2 Why real-world sites are likely *worse*, not better

The synthetic sites hold un-probeable behaviors to ~29% by construction. On real targets the un-probeable class is
plausibly larger and more varied: authenticated-only endpoints, role matrices, rate limits and quotas, A/B and
feature-flag branches, geo/currency tables, referral and affiliate logic, idempotency keys, webhook side effects,
and multi-step funnels are *the norm*, and every one is invisible to a stateless single-request prober. The
denominator-narrowing effect measured here is therefore a **lower bound** on the real-world undercount, not an
upper bound.

### 4.3 Mitigation candidates (documenting, not implementing — this is research-only)

1. **Report `recallAll` as the headline, always paired with the un-probeable fraction.** The cheapest fix: never
   surface `recallProbeable` without the denominator it used and the fraction of behavior it excluded. Relabel it
   *instrument ceiling*, not *recall*.
2. **Auth-aware probing.** Give the prober a login vocabulary (mint and carry a `Cookie`) so auth-gated fields
   (`cookie-auth`) and session-scoped state enter the observable contract. Converts the largest single class here.
3. **Chain extension / stateful sequences.** Let the enumerator drive multi-step sequences — oscillate a status
   field, `POST /carts` before ordering — to reach history-dependent guards (`long-chain`, `multistep-session`).
4. **Header fuzzing over a candidate dimension set.** Sweep `Referer`, `X-Ship-Country`, and similar request
   dimensions so referrer/geo-gated logic (`referrer-gate`, `geo-gate`) becomes visible.
5. **Stochastic / repeated sampling.** Fire repeated and windowed requests to surface rate limits and other
   history-of-requests properties (`rate-limit`).
6. **Derivation hypotheses beyond substring containment.** For `hash-id`-class rules, test candidate transforms
   (hashing, encoding) rather than requiring shared substrings — otherwise a random-value clone passes and the
   mechanism is mislabeled as covered.

Each mitigation *moves behaviors from un-probeable to probeable*, shrinking the gap. None can drive it to zero:
some behavior is un-probeable in principle (non-deterministic output, external side effects), and for those the
honest move is to **count them in the denominator and report them as un-recovered** — exactly what `recallAll`
already does and what a fidelity headline must do.

### 4.4 Central contribution, restated

The denominator is the whole story. `recallProbeable` answers *"of the behaviors my instrument can see, how many
did I recover?"* — a useful diagnostic of the enumerator's coverage of the reachable set. `recallAll` answers *"of
the behaviors that exist, how many did I recover?"* — the only reading that is a **fidelity** claim. On seven sites
engineered so the two diverge, they diverge by **20.8 points aggregate**. The project's recall claim survives **only
when phrased over `recallAll`**; quoted over `recallProbeable`, it systematically undercounts un-probeable behavior.

---

## Appendix — reproducibility

- **Run:** `node research/harness.js` (boots each synthetic server on an ephemeral port; imports production
  enumerator + prober unmodified).
- **Sites:** `research/synthetic-cases/*.js` (7 servers + `_util.js`). Each is independently bootable
  (`node research/synthetic-cases/<site>.js`) and self-documents its probeable / un-probeable behaviors.
- **Per-site measurements:** `research/measurements/<site>.json` — each carries `{claimed_recall, true_recall,
  gap, ...}` plus a full `probe_detail` audit trail.
- **Aggregate:** `research/measurements/_aggregate.json`.
- **Formula parity:** the harness's `recallProbeable` / `recallAll` definitions mirror
  `cloner/logic-oracle-bench.js`; the un-probeable classification is *measured* (probe the behavior's own truth),
  not assumed, and the leak invariant guarantees clean denominator separation.
