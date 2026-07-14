# Mockingbird — the real capability list

**What it does:** point it at a web system you don't own and it stands up a **running clone** — the
system's *look*, its *read surface*, and its *write rules* — as one `node server.js`. Everything is
recovered **read-only** and **IP-clean**: never a valid write, never a login, never a line of their
code.

---

## Recovery sources (how it captures)

| # | Source | Recovers | Notes |
|---|--------|----------|-------|
| 1 | **Published API schema** | full contract + all validation | OpenAPI 3 · Swagger 2.0 · GraphQL introspection. Merges `allOf`/`oneOf`/`anyOf`, follows `$ref` (cyclic-safe). Best-effort YAML. |
| 2 | **Live API read traffic** | response shapes, list envelopes, pagination/sort, nested JSON | observe GETs only |
| 3 | **HTML form constraints** | required · pattern · min/max · maxlength · type · `<select>` enums | static DOM, no submit |
| 4 | **Client-side validation behavior** | rules that live only in runtime JS | blur/change (no submit) → validation message → rule kind |
| 5 | **Shipped JS bundle** | zod / yup / joi schemas | static scan, works on minified bundles |
| 6 | **Invalid-submit → 422/400** | server-only rules the client doesn't enforce | form submit or direct API POST (invalid data only — always rejected); parses NestJS/class-validator formats |

## What it recovers

- **Read surface** — endpoints, response shapes, list envelopes, pagination/sort, nested objects;
  realistic seed data (published `example` values + name-aware synthesis: url/email/phone/uuid/color…).
- **Write rules** — required, enum, format (email/url), regex pattern, min/maxLength, numeric range,
  cross-field conditionals.
- **Behavior** — foreign-key relationships (resolved to real sibling resources, rendered as dropdowns
  + clickable links), `readOnly`/server-managed fields, computed/derived fields, the full CRUD
  lifecycle, referential integrity, persistence.
- **Contract at scale** — the entire API surface (hundreds → thousands of resources).
- **Frontend** (via `--url` + the frontend pipeline) — a structural + styled UI clone with regenerated
  content.

## The deployable

One `node server.js` = a working admin app: browse real-shaped data (search + pagination), create /
edit / delete with foreign-key dropdowns, real-rule validation surfaced inline, data that persists
across restarts, optionally **brand-themed** to the target.

## Proven at scale (each boots + enforces)

| Target | Domain | Resources | Source |
|--------|--------|-----------|--------|
| **GitLab** | dev platform | 803 (935 tables) | GraphQL introspection |
| **Stripe** | payments | 293 | OpenAPI 3 |
| **GitHub** | dev platform | 238 | OpenAPI 3 |
| **Kubernetes** | orchestration | 223 | Swagger 2.0 |
| **Box** | storage | 98 | OpenAPI 3 |
| **Twilio** | telecom | 62 | OpenAPI (form-encoded) |
| **Adyen** | payments | 23 | OpenAPI 3 |
| **escuelajs** | store | 3 + FK | live reads + invalid-submit rules (full fusion) |

## Speed (live demo)

- **Concurrent capture** — independent probes/fetches run in parallel (deterministic; `--fast` drops
  the throttle only on owned/authorized targets).
- **Batched schema** — an 800-table clone boots in **~0.5s**.
- **Pre-warm cache** — `--prewarm` captures ahead; the live `--cache` command is instant. Stall
  budget: **~15s cold, sub-second pre-warmed**.

## Commands

```
# frontend UI clone
node cloner/run.js <url>
# read surface (reference engine)
node cloner/api-observe.js --base <api> --paths /a,/b --out <dir>
# write rules (deep mode)
node cloner/deep-crack.js (--url <page> | --base <api> | --schema-url <spec>) --out <dir>
# read + write backend (fusion)
node cloner/fuse-clone.js --base <api> --paths /a,/b [--url <page>|--api-submit] --out <dir>
# ONE deployable (UI + reads + enforced writes), themed, cached
node cloner/full-clone.js (--schema-url <spec> | --base <api> --paths /a,/b [--url|--api-submit]) \
     [--max-resources N] [--fast] [--prewarm|--cache] --out <dir>
node <dir>/server.js        # → http://localhost:4300  (+ <dir>/DEMO.md)
```

## Safety posture

- **Read-only** — never sends a valid write; the only writes are *invalid* payloads that are rejected
  (422/400). Refuses to mutate a third party's live data (`enforceSafety`).
- **Polite** — honors `robots.txt` (Disallow + Crawl-delay) and a rate-limit floor; `--fast` only
  lifts these on owned/authorized targets.
- **IP-clean** — recovers rules, shapes, and contract; never copies source code, design assets,
  branding, or real data. Error-message text is used to *classify* a rule, then discarded.
- **Auditable** — every run writes a `SAFETY.md` manifest (mode, sources, robots, rate-limit).

## Honest limits (what it does NOT capture)

- **Internal business logic, real data, and workflows** behind the API — not outside-observable, so
  not recoverable by any outside-in tool.
- **Auth-gated schemas/data** without a token (GitHub GraphQL, Shopify Admin, live Stripe data).
- **Bot-blocked or robots-disallowed** hosts.
- **Complex YAML-only specs** — parsed best-effort (simple YAML works; deep nesting is partial).
- **GraphQL with introspection disabled**, or query-only APIs (nothing to recover — handled gracefully).
- **Fragile SPA `--url` crawls** — the `--base` (schema / api-submit) path is far more reliable for
  real sites.
