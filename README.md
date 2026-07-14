# Mockingbird

**An outside-in recovery toolkit.** Point it at a web system you don't own and it recovers — *read-only*
and *IP-clean* — the system's **contract, validation, behavior, and inferred logic**, then lets you run
that as a clone, a mock, an editable scaffold, or a drift gate. Never a valid write, never a login,
never a line of their code.

One engine (`recover → compile → serve`) fronts five tools:

```
mockingbird <command> [args]

  clone      stand up a running, branded clone (UI + reads + enforced writes)
  mock       instant rule-enforcing MOCK/sandbox (scenarios, latency/error injection, stateless)
  eject      generate an EDITABLE backend project (validation + behavior as real code + LOGIC.md)
  snapshot   freeze a target's CONTRACT to a comparable JSON
  diff       diff two contracts → breaking-vs-safe report (CI gate; exits 1 on breaking)
  recover    recover the write RULES from a target (schema / JS / behavior / invalid-submit)
  observe    recover the READ surface (shapes, envelopes, pagination) from a live API
  ui         clone a page's FRONTEND (structural + styled, IP-clean)
```

## The recovery ladder

Each rung is recovered from the outside; the tools expose it, and the honest wall is marked where
outside-in recovery stops.

| Rung | What's recovered | How | Tool surface |
|------|------------------|-----|--------------|
| **Contract** | endpoints, response shapes, list envelopes, pagination, relationships | OpenAPI 3 · Swagger 2 · GraphQL introspection · live GET traffic | `snapshot` · `observe` |
| **Validation** | required, enum, format, pattern, length, range, conditionals | HTML attrs · shipped JS (zod/yup/joi) · invalid-submit → 422 | `recover` · `mock` |
| **Behavior** | state machines, cascade side-effects, computed fields, aggregate rollups, FK integrity | mutating deep-probe on an **owned** instance | `eject` (emitted as editable code) |
| **Inferred logic** | the *non-observable* business logic behind each endpoint | heuristics + optional LLM enrichment (`LOGIC.md`) | `eject` |
| ⛔ **Source of truth** | proprietary logic, real data, private workflows | *not outside-observable — not recoverable by any outside-in tool* | — |

## Quick start

```bash
# instant, rule-enforcing MOCK of any published API — realistic data, real 422s, in seconds
mockingbird mock --schema-url https://petstore3.swagger.io/api/v3/openapi.json --port 4000
#   control plane:  GET /__mock/spec · POST /__mock/{scenario,config,reset}
#   force states:   curl -H 'X-Mock-Scenario: pet=empty'  localhost:4000/pet      # empty list
#                   curl -H 'X-Mock-Scenario: pet=error:503' localhost:4000/pet   # forced failure

# a running, branded CLONE (UI + reads + enforced writes), pre-warmable for instant demos
mockingbird clone --base https://gitlab.com/api --graphql /graphql --max-resources 60 --out demo
node demo/server.js        # → http://localhost:4300   (+ demo/DEMO.md)

# EJECT to an editable backend project — validation + recovered behavior as real source + LOGIC.md
mockingbird eject --spec ./demo/clone-api --out ./project
node project/server.js && (cd project && node --test)

# contract-drift CI gate
mockingbird snapshot --schema-url <spec> --out v1.json
mockingbird diff v1.json v2.json      # exits 1 on a breaking change
```

Zero runtime dependencies for the generated backends/mocks (`node:http` + `node:sqlite`).
`npx` / `bin`: `mockingbird` (see `package.json`).

## What separates it from an echo-mock

- **Multi-source recovery** — schema **and** live traffic **and** shipped JS **and** the API's own
  rejection (422) — so it works even with no published spec.
- **It enforces** — bad writes get the target's *real* validation (not an echo), FK integrity, state
  machines. `eject` emits that behavior as code you own.
- **Realistic seed + relationships**, brand-matched UI, pre-warm cache for sub-second demos.
- **Scenario/latency/error injection** for testing the empty / slow / failing states your UI must handle.

## Proven at scale (each boots + enforces)

GitLab **803** resources (935 tables) · Stripe **293** · GitHub **238** · Kubernetes **223** · Box **98**
· Twilio **62** · Adyen **23** · escuelajs (full live read+write fusion). Full list:
[`docs/capabilities.md`](docs/capabilities.md).

## Safety posture

- **Read-only** — never sends a valid write; the only writes are *invalid* payloads that are rejected
  (`enforceSafety` refuses to mutate a third party's live data).
- **Polite** — honors `robots.txt` (Disallow + Crawl-delay) and a rate-limit floor; `--fast` only lifts
  these on owned/`--authorized` targets.
- **IP-clean** — recovers rules, shapes, and contract; never copies source code, design assets,
  branding, or real data. Each run writes a `SAFETY` manifest.

## The conformance loop (recovery oracle)

Recovery quality is anchored by a **conformance checker**: a clean-room fixture is cloned from its
recovered spec, then the clone is re-graded against the captured original across four layers
(structural · style-token · pixel-visual · behavioral). The captured original **is the test oracle** —
"done" is measured against reality, not self-judged.

```bash
node fixture/server.js                 # the oracle target (http://localhost:4173)
bash scripts/conform.sh                # exit 0 ⇔ every probe conforms (mutations run isolated)
node --test                            # the full suite
```

Layout: `cloner/` (the tools) · `checker/` (conformance grader) · `fixture/` (the oracle) ·
`docs/capabilities.md` (the capability list). Real-site artifacts live outside the repo in
`$HOME/mb-scratch/` by IP hygiene.
