# Backend cracking — recovering a conformant backend from the frontend

## Premise (honest scope)

You cannot recover a backend's *source* from the outside. You CAN recover a **behavioral
replica bounded by observation coverage** — a mock backend that returns the same responses
for the same requests the real one was observed to handle, and the conformance grade tells
you exactly how much of the observed surface it reproduces.

Three tiers of recoverability:
- **Tier 1 — observed (ground truth):** every request the frontend makes + every response.
  Endpoints, methods, request/response shapes, status codes, validation you can trigger.
- **Tier 2 — inferable (LLM + observed patterns):** CRUD semantics, id allocation,
  relationships (FKs in response bodies), filter/sort, validation rules, state transitions.
- **Tier 3 — unobservable (no method recovers it):** untriggerable business logic (pricing,
  ranking, permissions), computations whose input space you can't exercise, other-users'
  data, async/cron/webhooks/payments, server-side enforcement. We are transparent that the
  replica STUBS these — the suite simply doesn't contain what we couldn't observe.

**The lever is coverage.** Every input we exercise moves behavior from Tier 3 → Tier 1. So
"cracking the backend" = (a) actively probing the API to widen the observed surface, then
(b) building a replica that conforms to it, then (c) grading the replica by replay, then
(d) looping to raise coverage. It is the backend analog of the page-conformance loop.

## Safety

Aggressive probing MUTATES data. It is only run against:
- our own fixtures, or a target spun up via `--target-cmd` (isolated, reset-per-probe), or
- a target the user explicitly authorizes.
Against a live third-party site we stay READ-ONLY + the existing destructive-keyword
denylist. The probe planner tags every request `mutates:true|false` so the runner can
enforce this.

## Architecture (mirrors the frontend loop)

```
recovered API contract + data model
        │
  buildApiProbePlan()  → an ORDERED request battery with captured variables:
        │                 list → create(valid)→capture id → read → update → read
        │                 → delete → read(404) → create(invalid)→422 → filters
        ▼
  api-probe (runner) → replay the plan against the GOLDEN backend (isolated/authorized),
        │              record request→response pairs = api-suite.json (the backend ORACLE)
        │              + inferInvariants() (id monotonic, deleted→404, invalid→422, …)
        ▼
  agent builds clone/server.js's mock API from the contract + api-suite alone (no source)
        ▼
  api-check (grader) → replay the SAME plan against the candidate, compare per step
        │              (status + response shape + invariants) → score + divergences
        ▼
  loop: divergences → refine the mock / add probes to raise coverage
```

The api-suite is to the backend what the conformance suite is to the frontend: a
replayable, falsifiable oracle. Whatever the replica gets wrong, the grade names it.

## Build slices

- **M0 (this slice):** pure cores + fixture proof.
  1. `cloner/lib/apiprobe.js` — `buildApiProbePlan(contract, dataModel)` (pure, tested).
  2. `cloner/lib/apiconform.js` — `inferInvariants(results)` + `gradeApiResponses(golden,
     candidate)` (pure, tested).
  3. `cloner/api-probe.js` — run the plan against a base URL (mutations only on isolated/
     authorized targets), write `api-suite.json`.
  4. `checker/api-check.js` — replay the suite against a candidate backend, grade.
  5. Prove on the fixture: probe → suite → agent builds a mock Contacts API from the
     contract+suite alone → api-check scores how much backend behavior it reproduced.
- **M1+:** coverage exploration (edge inputs, sequences, auth states); LLM backend-logic
  inference; per-collection invariant libraries; wire into the main pipeline + dashboard.

## M0 result (2026-06-30) — PROVEN on the fixture

Built end-to-end and demonstrated on the Contacts CRUD fixture:
- `cloner/api-probe.js` ran a **12-step** battery (CRUD lifecycle + validation + filter +
  malformed/404) against a fresh isolated golden instance → `api-suite.json`
  (status codes 200×6, 201, 400, 404×2, 422×2) + 4 inferred invariants.
- A fresh agent built `clone-api/server.js` from **only** the contract + api-suite
  (no fixture source) — a 215-line zero-dep mock backend.
- `checker/api-check.js` replay-graded it: **28/28 checks → score 1.0.** The replica
  reproduces every observed endpoint, the validation rules it *inferred from the 422
  examples* (required name, email format, per-field error maps, 400 on malformed JSON), and
  all four invariants (fresh monotonic id, read-back persistence, delete→404, invalid→4xx).
- Self-grade (fixture vs a fresh fixture instance) is also 1.0 — the oracle reproduces itself,
  so the grader is calibrated.

**Verdict.** For a CRUD/content/catalog backend whose behavior is fully *triggerable*, a
conformant replica is recoverable from the frontend and the score *measures* it. The 1.0 here
reflects that the fixture has no Tier-3 hidden logic — on a real app the score drops and the
named divergences are exactly the un-observable surface. The number is honest by construction.

The frontend page pipeline is unaffected (fixture still 12/12 clean on the gradeable layers);
49 unit tests green.

## M1 result (2026-06-30) — PROVEN on a LIVE public API (jsonplaceholder)

Ran the same loop against `jsonplaceholder.typicode.com/posts` — a real, public, json-server
"fake" API (a canonical safe sandbox: writes are no-ops, nothing is harmed). The crack
recovered its TRUE behavior, quirks included:
- `GET /posts`/`?userId=` → 200 arrays; `GET /posts/:id` → 200 or 404.
- `POST /posts` → 201 with the fixed fake id **101** — but **`GET /posts/101` → 404** (writes
  never persist). Invalid `{}` body → **201** (no validation). Malformed body → **500**.
  `PUT` on a non-existent id → **500**.
- `inferInvariants` honestly asserted only **fresh-id + delete-then-notfound** — NOT
  `readback-persists` (the API doesn't persist) and NOT `invalid-rejected` (it doesn't
  validate), because the golden itself doesn't exhibit those. (This gating was the M1 flywheel
  fix the live API surfaced.)
- A fresh agent built a 135-line mock from the contract + suite alone, reproducing the quirks
  (non-persistence, no validation, 500-on-edge). `api-check` → **24/24 = score 1.0.**

**The honest punchline.** Conformance is to OBSERVED behavior, not an idealized backend — a
"better" CRUD replica that *persisted* and *validated* would FAIL against jsonplaceholder. So
the score isn't "did we build a good backend," it's "did we reproduce the real one," and the
divergences (none here) would name exactly where a replica deviates from observed truth.

Two backends now cracked from the outside and graded: a real CRUD app (fixture, 1.0) and a
live public API (jsonplaceholder, 1.0). For a backend whose behavior is triggerable, the
replica is recoverable AND the grade measures it. 49 unit tests green; frontend untouched.

## M2 — ACTIVE reconstruction of a real app's backend (in progress)

M0/M1 were *passive* (replay what the frontend fired). M2 makes it *active*: discover the
surface, hypothesize the rules, verify each with a targeted probe, reconstruct, grade with an
explicit coverage + Tier-3 frontier. Built against a controlled ground-truth target so recall
is measurable. (Plan: `~/.claude/plans/eager-squishing-raven.md`.)

**Controlled target `fixture-v2/`** — a Contacts+Companies API with KNOWN logic: a `companyId`
FK (bad ref→422), a computed `slug=slugify(name)`, an auth gate (`POST /api/login`→token gates
`GET /api/admin/contacts`), and a HIDDEN email-uniqueness rule (dup→422, only a duplicate
reveals it).

**M2a — auth + safe probing (DONE).** `cloner/lib/authheaders.js` turns a Playwright
storageState into Cookie/Bearer headers; `apirunner` carries static auth + templates `{var}` in
per-step headers, so an in-band login can capture a token and reuse it. Proven on fixture-v2's
gate: 401 → login → `Authorization: Bearer {token}` → 200. Safety: live writes are read-only by
default, allowed only against isolated/sandbox/`--authorized` targets, throttled + budgeted.

**M2b — active discovery (DONE, 100% recall).** New DISCOVERY probe kinds (required-omit,
enum-out-of-domain, FK bad-ref, uniqueness seed+dup) + `apicoverage.analyzeProbeResults` read
the results into the input contract. **Probing fixture-v2 with no source recovered its ENTIRE
validation domain exactly**: required=`[name,email]`, `status∈{Active,Lead,Archived}`,
FK=`[companyId]`, and the **HIDDEN** `unique=[email]` rule — the Tier-3→Tier-1 move in action.

**M2c — computed-field detection (DONE).** `apicoverage.detectComputedFields` + a TRANSFORMS
library find a server-DERIVED output field that's a deterministic function of an input across
create observations — and deliberately DON'T claim fields they can't explain (timestamps stay
Tier-3). Probing fixture-v2 recovered **`slug = slugify(name)`** exactly. So the FULL backend
semantics of fixture-v2 are now recovered from the outside: required `[name,email]`, status
enum, `companyId` FK, hidden `email` uniqueness, AND `slug=slugify(name)` — 100% recall.

**M2d — reconstruct → grade → iterate (DONE, the capstone).** The discovery probes are
themselves *graded steps*, so a faithful replica must implement every discovered rule to score
1.0 (the reconstruct agent is the hypothesis engine; `api-check` is the verifier). A backend
`fixTaskFor` turns each divergence into a named repair instruction.
- **Capstone result:** a fresh agent built a backend from ONLY the contract + enriched suite
  (discovered constraints + invariants, no source) and `api-check` graded it **47/47 = 1.0** —
  it reproduced the FK, the hidden uniqueness rule, the computed slug, the enum domain, and the
  required fields.
- **Negative control (the grade is real):** the *v1* backend (no FK/unique/slug) graded against
  the v2 oracle FAILS, with fix-tasks naming each gap exactly — "Reject an unknown foreign-key
  reference (422)", "This field must be UNIQUE", "Computed field broken: slug: want
  slugify(name)=…, got undefined". A faithful replica → 1.0; an unfaithful one → named repairs.

**M2e — honest report + the Tier-3 frontier (DONE).** `apicoverage.summarizeRun` turns a graded
run into `{ conformance, coverage, tier3, summary }`; `api-check` prints it on every grade, so
the score is NEVER presented bare. The key property: even a perfect score names its residue —
the enriched fixture-v2 grade reads **"100% conformant over an observed coverage of 5 endpoints
/ 5 verified rules; Tier-3 residue: server-derived field `createdAt`; `updatedAt`"** (we
reproduce the timestamps' shape but honestly flag that their value logic is unconfirmable).

**Field test — realworld.qa.guru (Conduit), a real uncontrolled app.** The raw-HTTP runner
worked against the live API and recovered its true behavior: `GET /tags`→`{tags}`,
`GET /articles`→`{articles}`, `GET /articles/<missing>`→404, and **progressive validation
discovery** on registration (`POST /api/users {}`→422 "username required", then
`{username}`→422 "email required"). Honest findings: (a) the read surface is recovered
conformantly; (b) Conduit reports validation errors with the field name in the *message* not the
key (`{errors:{body:[…]}}`), so per-field rules sit at the Tier-2/3 boundary for key-based
discovery — named, not faked; (c) write semantics (article CRUD, slug derivation,
`favoritesCount`, author FK) are Tier-3 on a read-only run — they'd need an authorized throwaway
account + mutations. The headline is exactly the honest framing M2 set out to deliver: **high
conformance over partial coverage on a write-heavy app, with a large Tier-3 residue NAMED.**

### M2 verdict
Backend cracking now works on a backend with GENUINE hidden logic. Against the controlled
`fixture-v2`, active probing recovered — from the outside, no source — required fields, the
status enum, the `companyId` FK, the HIDDEN email-uniqueness rule, and the computed
`slug=slugify(name)` (100% recall), and a replica reconstructed from only that observation
scored 47/47=1.0; the negative control proves the grade has teeth. Against the live Conduit API,
the same machinery recovers the read surface + validation behavior and honestly names the Tier-3
write residue. The score is always contextualized by coverage, and what we can't crack is named.

59 unit tests green; M0/M1 self-grades still 1.0; frontend pipeline untouched (fixture 12/12).
