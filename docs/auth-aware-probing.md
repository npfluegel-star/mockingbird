# Auth-aware probing — closing the recall gap on session-gated behaviors

## The problem

`research/enumerator-vs-prober-tension.md` measured a systematic, one-signed recall gap:
the enumerate→probe pipeline **claimed** 0.708 recall but **truly** recovered 0.500 across
7 synthetic sites (20.8pp aggregate). The worst case was `cookie-auth` at **26.7pp**
(claimed 0.667, true 0.400).

The root cause on `cookie-auth` is that the prober (`cloner/lib/prober.js`) was **stateless**:
every request carried only `{content-type}`, never a session cookie. Two fields exist *only*
for an authenticated session:

- **`role`** — elevated to `"admin"` only when an admin session sends `role=admin`; otherwise
  forced to `"member"`.
- **`internal_note`** — accepted and returned only to authenticated sessions.

Neither field appears in an anonymous response, so contract recovery (which only sees the
anonymous projection) omits both. The enumerator never targets them and the prober never
exercises their logic. They were invisible by construction — labeled `un-probeable`.

## What the auth-aware prober does differently

The fix is **additive, not a redesign**. Auth is treated as *a header plus one new HTTP
primitive*, not a new probing model. Three small changes:

### 1. A `login()` primitive (`cloner/lib/prober.js`)

```js
export async function login(base, { path = "/login", method = "POST", body } = {})
```

POSTs credentials to an auth endpoint, reads the `Set-Cookie` response header, and returns the
`name=value` pair (attributes like `Path`/`HttpOnly` stripped) ready for a `Cookie` request
header — or `null` if no cookie was minted. This is the only new network operation.

### 2. A cookie carry on `runProbe()`

`runProbe(prediction, base, resource, opts = {})` gained an optional 4th argument. When
`opts.cookie` is present it is injected into the request headers:

```js
const ANON = { "content-type": "application/json" };       // unauthenticated (the auth CONTROL)
const H = opts.cookie ? { ...ANON, cookie: opts.cookie } : ANON;
```

When `opts.cookie` is absent, `H === ANON` and **every existing probe behaves byte-for-byte as
before**. Every one of the 210 tests passes unchanged; the optional 4th argument is inert for all
existing `runProbe(pred, base, resource)` call sites. The `raw()` and `create()` helpers gained an optional
`headers` parameter (defaulting to `H`) so a single probe can issue the *same* create with the
session (`H`) and without it (`ANON`).

### 3. Two auth-gated probe types — each with the anonymous request as its built-in control

The prober's design principle is *control experiments* — never confirm a behavior a plainer
explanation could produce. Auth-gated behaviors get a natural control: **the same request
without the session.**

- **`auth-gated-field`** (e.g. `internal_note`): create *with* the cookie and confirm the field
  is stored+returned; then the **control** — the identical create *without* the cookie — must
  show the field absent. Confirmed only if present-with-session ∧ absent-without.

- **`auth-gated-value`** (e.g. `role`): create *with* the cookie sending an arbitrary sentinel;
  if the server stores the sentinel verbatim the field merely echoes input → **refuted** (it is a
  plain field, not a value gate, steering to `auth-gated-field`). If the sentinel is *not* echoed
  (server-controlled), the control — anonymous request — must not observe the field at all.
  Confirmed only if server-controlled-under-session ∧ absent-without.

Without a cookie both types short-circuit to `inconclusive` ("login() first") — the prober never
guesses at a behavior it cannot set up cleanly.

## The login + cookie-carry mechanism, end to end

The harness (`research/harness.js`) exercises the capability on any site that declares an `auth`
block (`cookie-auth.js` declares `auth: { login: { path: "/login" } }`):

1. **Login.** `login(base, site.auth.login)` mints a `session=…` cookie.
2. **Authenticated observation.** Create one account *with* the cookie (using a throwaway email so
   the observation doesn't consume the canonical sample value the uniqueness probe relies on) and
   read the response. Any field present in the authenticated projection but absent from the
   anonymous contract is an **auth-only field** — here, `role` and `internal_note`.
3. **Auth-aware enumeration.** For each discovered auth-only field, emit *both* auth-gated
   predictions (`auth-gated-value` + `auth-gated-field`) and let the live server prune — the same
   "cast the widest net, verify keeps what's real" philosophy as `enumerateAll`.
4. **Probe with the cookie.** Every probe in the pipeline carries `{ cookie }`.

The prober keeps exactly the right one per field, with no false confirmations:

| discovered field | `auth-gated-value` | `auth-gated-field` |
| ---------------- | ------------------ | ------------------ |
| `role`           | **confirmed**      | inconclusive (input forced to `member`, never stored) |
| `internal_note`  | refuted (echoes input) | **confirmed**  |

## New recall on `cookie-auth`

Measured by `research/harness.js` (writes `research/measurements/cookie-auth.json`):

| metric | before (stateless) | after (auth-aware) |
| ------ | ------------------ | ------------------ |
| probeable / un-probeable | 3 / 2 | **5 / 0** |
| recovered behaviors | 2 (`id`, `email` transform) | **4** (+ `role`, `internal_note`) |
| true_recall (recallAll) | 0.400 | **0.800** |
| claimed_recall (recallProbeable) | 0.667 | 0.800 |
| **gap** | **0.267 (26.7pp)** | **0.000** |
| false confirmations | 0 | 0 |

`role` and `internal_note` moved from `un-probeable` to `probeable` — the site's `probeClass`
labels were updated to reflect that the capability, not the labeling, changed. The gap closes
because the previously-invisible behaviors are now both *counted* (probeable) and *caught*
(recovered): `true_recall` rises to meet `claimed_recall` rather than the claim dropping to meet
the truth.

**Aggregate impact** (7 sites): gap 20.8pp → **17.2pp**; true_recall 0.500 → 0.559; worst case
moves off `cookie-auth` (now 0.000) to `referrer-gate` / `long-chain` (0.267). The remaining
`cookie-auth` miss — `email` uniqueness not covered *in the pipeline* — is a pre-existing
probe-ordering artifact (the probeability pass pre-registers the sample email), unrelated to auth,
and it lowers claimed and true recall *equally*, so it contributes nothing to the gap.

## Does this generalize? (OAuth, API keys, JWT)

The mechanism has two seams: **how a credential is obtained** (`login()`) and **how it is carried**
(a request header on `runProbe`). The carry generalizes directly; the acquisition is a small
per-scheme adapter.

| scheme | acquisition (`login()` analog) | carry | notes |
| ------ | ------------------------------ | ----- | ----- |
| **Cookie session** | POST creds → `Set-Cookie` | `Cookie: session=…` | ✅ implemented |
| **API key** | none (static, provided) | `Authorization: Bearer …` / `X-Api-Key: …` | carry only; skip step 1 |
| **JWT** | POST creds → token in JSON body | `Authorization: Bearer <jwt>` | parse body, not `Set-Cookie` |
| **OAuth 2** | full redirect/code-exchange dance | `Authorization: Bearer <access_token>` | acquisition is multi-step; carry identical |

The generalization already present in the code: `runProbe`'s `opts.cookie` is really "an auth
header value," and the differential-control pattern (authenticated request vs. the same request
without the credential) is **scheme-independent** — it works for any header-carried credential.
The clean next step is to rename `opts.cookie` → `opts.authHeaders` (a `{name: value}` map) so
Bearer/API-key schemes drop in without touching the probe logic, and to widen `login()` into a
small strategy switch keyed on the auth scheme (`set-cookie` | `json-token` | `static`). Neither
requires a redesign — the probing model (predict → experiment → let the server decide, with a
control) is unchanged.

**Where it stops:** auth-aware probing recovers behaviors gated behind *a credential the prober
can obtain and replay on a stateless request*. It does **not** reach behaviors that need genuine
multi-request session state (CSRF token round-trips, server-side per-session workflow, step-up
re-auth) — those are the province of the stateful/multistep cases and remain out of scope here.
