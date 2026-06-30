# Real-site runs (reference)

Mockingbird validated against real, public, **purpose-built-for-automation** sandbox
sites (sites that exist specifically to be crawled). Captured artifacts and generated
clones are kept OUT of this repo (under a scratchpad) for IP hygiene — clones reproduce
**structure + behavior** with regenerated placeholder content, never the sites' content.
This file records methodology and outcomes only (no third-party content): URL-template
patterns, recovered field names/types, and conformance numbers.

## Run 1 — books.toscrape.com (static HTML catalog)

- **Probes:** hand-seeded 5 (home, page-2, a category, two detail pages) — done before
  the explorer learned history routing.
- **Capture:** live, throttled, fresh session per page. Static server-rendered HTML →
  0 XHR per page.
- **Recovered:** 5 screens, full component trees, real design tokens (Helvetica stack,
  Bootstrap-ish palette, type scale), **62 selector-level style rules**.
- **Entity:** none from API (no API). **DOM-derived** inference recovered a `Product`
  entity (image, rating, title, price, availability) from a repeated card component.
- **Full loop:** cub built a clone from the spec only (placeholder content), then the
  conformance gate graded it vs the captured pages:
  - structural **1.0**, style-token **1.0**, behavioral **1.0**, visual **0.83–0.91**.
  - Visual divergence is BY DESIGN — content was regenerated (IP-clean), so pixels
    differ on text/images while layout/styling match. Structural + style-token are the
    right faithfulness signal for a content site.

## Run 2 — quotes.toscrape.com (history-routed; AJAX/JSON variant)

- **Probes:** **auto-explored, no hand-seeding** — the upgraded explorer discovered the
  site's route templates itself, then a `/scroll` probe was added to hit the AJAX API.
- **History-route discovery + template dedup:** collapsed to ~7 templates —
  `/`, `/login`, `/author/:item`, `/tag/:item`, `/tag/:item/page/:id`, `/page/:id`.
  All authors/tags collapse to one template each (no per-author explosion).
- **Entity:** **API-derived** this time. The `/scroll` page's AJAX call to
  `GET /api/quotes?page=N` let emit-spec recover a `Quote` entity straight from the
  network JSON — including a nested `author` object and a `tags` array. API contract:
  `GET /api/quotes ?page → 200`; coverage flagged the read-only CRUD gaps.
- **Recovered chrome:** 8 screens, 42 style rules, design tokens.

## Run 3 — saucedemo.com / Swag Labs (auth-gated React SPA)

- **Login pre-step:** `login.js` logs in once (published demo creds, `--user-sel/--pass-sel/
  --submit-sel`, `--success-url /inventory.html`) and saves the authenticated Playwright
  storage state. `explore.js`/`capture.js` consume it via `--auth`. Session files are
  gitignored (live credentials) — never committed.
- **Gate proven:** `/inventory.html` WITHOUT the session → bounced to the login page
  (0 items); WITH the session → the real inventory app (6 items, no login form).
- **Authenticated capture:** 3 walled screens captured (`/inventory.html`,
  `/inventory-item.html?id=N`, `/cart.html`) using `--auth` + `--seed`. emit-spec
  recovered an `Inventory` entity (DOM-derived, 6× `.inventory_item`: image/title/price)
  and 64 style rules — all from behind the login.
- **New limitation surfaced (discovery, not auth):** Swag Labs navigates via JS onclick
  — product titles are `<div>` inside `<a href="#">`, the cart is an `<a>` with no href.
  So href-based auto-discovery only sees the seed page; the detail/cart routes had to be
  hand-seeded. Next capability: **click-driven navigation discovery** (click candidate
  elements, observe the URL/state change, record the transition) to complement
  href-based discovery.

## Run 4 — the-internet.herokuapp.com (multi-page demo site; login auto-detect)

- **login.js auto-detection validated:** run with NO explicit selectors, it located the
  username/password/submit fields on its own and logged into the secure area.
- **Explorer on a many-route site:** auto-discovered 6 route templates (home + 5 example
  pages), honestly reporting 41 paths left unexplored at the budget. Captured cleanly,
  including an HTTP-Basic-Auth page (its 401 state).
- **Full loop (built every site):** cub built a 6-route clone from the spec only
  (placeholder content). Converged to **structural 1.0, style-token 1.0, behavioral 1.0
  on all 6**; visual 0.93–1.0 and region 0.36–1.0 diverge by design (regenerated content;
  the complex table page diverges most). entitySource: dom (Row entity via the new
  class-less sibling path).
- **Process win:** independent re-grade caught the worker's initial "all pass" over-claim;
  the **oracle-integrity guard verified the golden was untouched** ("oracle intact"), so
  the residuals were genuine clone gaps (a/img line-height 25.6→16px, ul padding-left
  40→0px, a table rendering 110 td vs 70). One targeted round converged it. No tool bugs
  this run — the hardening batch held.

## Run 5 — demoblaze.com (API-driven SPA) — hardening run

Demoblaze drives navigation via JS onclick AND loads its product list via AJAX after
render. It surfaced three real issues; two fixed, one documented:

- **Perf (fixed):** the first explore timed out (>5 min) — `--click-nav` spun a fresh
  browser context per candidate. Now isolation only when `--auth` protects a session;
  otherwise reuse the context. Added a per-page candidate cap (6) and a global click
  budget (24).
- **Widget-select noise (fixed):** the explorer probed a non-app styling `<select>`
  (options like `#000`, `0.5`, `raised`), emitting 9 junk probes. Now skips selects whose
  options are mostly CSS values, with a select-probe budget (6). Fixture unaffected (its
  status selects are real, kept).
- **AJAX-loaded nav discovery (open):** click-nav found no product/cart routes because
  demoblaze fetches `/entries` *after* the page settles, so the click-probe clicks before
  the product anchors exist. Next fix: have capture/explore wait for content to stabilize
  (a content-settle beyond networkidle) before reading candidates. Until then, AJAX-late
  nav targets need hand-seeding.

Net: demoblaze didn't yield a clean full-loop clone (too few real routes auto-discovered
without the AJAX-settle fix), but it hardened the explorer meaningfully.

**Run 5b — demoblaze resolved (after the hard-site fixes).** With content-settle,
screen-based budget (interaction probes no longer starve routes), and A1 modals, demoblaze
now auto-discovers the **product detail** (`prod.html`) and **cart**, and captures the
login/contact **modal** as a click-path probe (`screen-root--modal--examplemodal`). Two
residual noises were trimmed: a bare-fragment href (`#carouselExampleIndicators`) was being
treated as a route — now filtered in href discovery too (not just click-nav); and a
non-app styling `<select>` still leaks a couple of probes (bounded by the select budget).
The full click-nav crawl is slow on this heavy SPA (the scoreboard logs it TIMEOUT at 150s;
it completes with a larger budget).

## Run 6 — practicesoftwaretesting.com (Angular SPA + REST API behind Cloudflare) — FULL LOOP

The hardest target yet, and it converged.
- **Auto-explored** the Angular history-routed SPA (content-settle handled hydration):
  6 screens — home, category, rentals, contact (with a subject `<select>`), `/auth/login`,
  filters.
- **Deepest API recovery yet:** captured the cross-origin REST calls and recovered a rich
  nested `Product` entity (`product_image` / `category` / `brand` relations, field
  names+types only) from `GET /products`, plus 5 real endpoints (`/brands`,
  `/categories/tree`, `/product-specs/names`, `/products`, `/users/me`→401). **Caught the
  non-app-endpoint filter** along the way (the i18n bundle `en.json` was mistaken for an
  entity; `/cdn-cgi/*` + `/rum` polluted the contract — now filtered).
- **Full loop:** cub built a clone from the spec only — the captured DOM + the 145
  recovered style rules with placeholder content, **plus a mock API** matching the
  recovered contract (each page fires its recovered calls). Independently graded:
  **structural ~0.99, style-token 1.0, behavioral 1.0 on all 6** (the API contract
  reproduced); visual/region diverge by design (placeholder content). Oracle intact.

This proves the loop closes on a production-grade framework SPA with a real API — not just
sandboxes — recovering structure, styling, AND the behavioral API contract from the outside.

## What the runs together established

- The pipeline generalizes to real third-party sites we didn't design for.
- Both entity-recovery paths work: **DOM-derived** (static HTML) and **API-derived**
  (AJAX/JSON) — entitySource is recorded in the spec.
- Honest method boundaries, handled explicitly:
  - **Content sites trade off pixel-conformance vs IP-clean regeneration** — visual
    diverges by design; structural + style-token carry faithfulness.
  - **Route-template dedup** must handle word-slug ids (not just numeric) — added
    frequency-based id-slot detection (a position with many distinct sibling values is
    an id) plus trailing-slash normalization. Found and fixed during Run 2.

## Still open (next capabilities)

- **Auto-discovery of deep multi-step workflows** (wizards/checkout beyond one click) —
  one-step modal/non-URL state is handled (A1); chained N-step flows are hand-seeded.
- **Non-modal non-URL state** (tabs/accordions without a dialog role) — A1 targets
  dialog/modal states; other in-place state changes are future.

## Hardening batch + hard-site capabilities (added after the first campaign)

- **Oracle-integrity guard** — `conform.sh` refuses to grade if the golden/suite changed
  since emit-spec (a worker can't edit ground truth to pass).
- **Region-aware visual diff** — per-component bounding-box pixel layer localizes layout
  breaks the global ratio misses.
- **DOM entity robustness** — recovers entities from class-less repeated structures.
- **AJAX content-settle** (`settleContent`) — wait for DOM quiescence after networkidle;
  SPAs fetch data after networkidle, so this is required to see their content.
- **Modal / non-URL state discovery** (A1) — a click that changes structure without
  changing the URL (a dialog opening) becomes a replayable click-path probe. Verified on
  demoblaze (Log in → `#exampleModal`).
- **Infinite scroll / lazy load** (A2, `--scroll`) — `scrollToLoad` triggers lazy content.
  Verified on quotes/scroll: 10 items at first paint → 100 with `--scroll`.
- **Capability scoreboard** (`cloner/scoreboard.js`) — runs the roster and writes a
  content-free capability matrix to `docs/capability-matrix.md`.
- **Explorer robustness** — logged-out detection, form/select probe dedup, index
  canonicalization, screen-based budget (interaction probes no longer starve route
  discovery), fragment-nav filter (carousels/tabs aren't routes), widget-select noise
  filter, click-nav perf (isolate only under `--auth`; per-page + global click budgets).

## Run 7 — new-site generalization after closing the one-shot gaps (2026-06-29)

After the run-4 work (positional + ancestor-class context recovery, position-aware
style-token grader, seed/422 pinning, analytics filtering), three NEW public sites were run
through the full loop to prove style-token + behavioral generalize beyond the fixture. Each
clone was built by a **fresh agent from the compiled brief alone**; grading via
`site-conform.sh`. Artifacts kept out of the repo (scratch `SITE_DIR`).

| Site | Type | structural | style-token | behavioral | Notes |
|---|---|---|---|---|---|
| **realworld.qa.guru** (Conduit) | hash SPA + REST API | 0.92–0.98 (pass) | **1.0 on 2/5, 0.99–0.997 on rest** | **1.0 on all 5** | `screen-login` is a **full 5-layer conformance pass**; `screen-root` clean on all 3 gradeable layers. One convergence pass cut style mismatches **64→27**. |
| **todomvc.com** (React, client-side) | localStorage SPA, no API | 0.84–0.96 | 0.97–0.99 | 1.0 (vacuous, no API) | Behavioral trivially clean (0 app endpoints). Structural miss is a wrapper-site artifact (todomvc.com's nested `/examples/react/dist/#/…` paths collapse to one served page). |
| **automationexercise.com** | server-rendered e-commerce | 0.81–0.98 | 0.94–0.96 | 0 | Ad-saturated: the golden fires Google-ad endpoints (`/getconfig/sodar`, `/pagead/*`) that survive the analytics filter and no clone reproduces → behavioral floored. The messy-real-site data point. |

**What generalized:** behavioral is now **1.0 on clean-API sites** (RealWorld) — the analytics/
asset filter (`isAppEndpoint`, shared across the contract, the brief, and the grader) keeps
beacons from sinking it. Structural passes (>0.9) on every screen of every site. Style-token,
which run-3 left "unacceptable," reached **exactly 1.0 on real-site screens** (RealWorld root +
login) for the first time, and `screen-login` is a complete 5-layer clone of a live site.

**Discriminating-ancestor context recovery (DONE).** `recoverStylesheet` no longer keys
contextual rules by the *nearest* classed ancestor (often a SHARED wrapper like `.container`
that wraps both the white hero and the gray body, so `.container <sel> {white}` over-whitened
the body). It now picks the ancestor class that is **EXCLUSIVE to the variant** — present over
every instance of that variant and absent over every instance with a *different* style (base OR
other variants) — and prefers the shortest/fewest-class such ancestor (`.banner h1`, not a
brittle `.col-md-10.col-xs-12.offset-md-1 …` chain). The exclusivity test matters: a `.navbar`
that shows a green link on one screen and a dark link on another is NOT a clean predictor of
green, so no green rule is scoped to it (this removed a spurious `.pull-xs-right a.nav-link
{green}` rule that had leaked green onto the navbar's plain links on every non-home screen).
On RealWorld this cut over-broad contextual rules 56→42 and scoped the hero rules to `.banner`.

**Remaining residue (the next last-mile, in priority order):**
1. **One-shot builder placement variance.** With the recovery + grader now correct, the
   residual style-token misses on a complex SPA (RealWorld holds ~0.98 per fresh build) are a
   single-pass *builder* getting ~98% of contextual element-placement right but choosing a few
   containers differently each run. The conformance **loop** (feed the fix-tasks back) is what
   converges this — the fixture one-shots clean because it has little contextual ambiguity.
2. **Capture-time transient state.** A focused `:first-child input` (blue Bootstrap focus ring)
   and possibly `:hover`/active link states leaked into the golden and thus the recovered CSS.
   Capture should blur/normalize `:focus`/`:hover`/`:active` before snapshotting.
3. **Per-screen-varying styles a single global stylesheet can't express.** The recovered sheet
   is one aggregate across all screens, but the grader checks per-screen; a selector that
   genuinely resolves differently per page (not explained by any stable ancestor/position)
   can't be captured by one rule. Mostly handled now by context/position, but the true tail.
4. **Ad-endpoint behavioral** (automationexercise): widen `isAppEndpoint` to known ad networks
   (`sodar`, `pagead`, `doubleclick`, `googlesyndication`) or grade behavioral only on
   first-party-origin calls, so ad-heavy sites aren't floored.

## Run 8 — batch 2 + capture/recovery hardening (the flywheel, 2026-06-29)

A second batch (coffee-cart.app, expandtesting notes pages, openlibrary) plus a RealWorld
re-grade on the normalized golden. Each site surfaced a concrete recovery/capture gap that
was fixed under unit test — so the batch left the pipeline measurably better.

| Site | structural | style-token | behavioral | What it surfaced |
|---|---|---|---|---|
| **realworld** (re-grade, normalized golden) | 0.94–0.98 (pass) | 0.986–0.989 | **1.0 all 5** | focus-blue gone; residue is builder placement variance |
| **coffee-cart.app** (React, client-side) | 0.92–0.95 (pass) | 0.95–0.97 | 1.0 (no API) | clean small SPA; minor `li`/`a` placement |
| **expandtesting notes** | 0.81–0.85 | 0.97 | **0 → 1.0** | the ad-endpoint fix (below); structural floored by ad-injected DOM |
| openlibrary | — | — | — | **bot-challenge** ("verify-human") served to the headless browser — dropped |

**Fixes shipped this batch (each with `node --test` coverage):**
1. **Capture-state normalization** — blur focus + park pointer before snapshot, so `:focus`/
   `:hover` don't leak. Removed the focus-blue `.form-control:first-child input` rule at the
   source (verified: 0 such rules in the re-captured RealWorld CSS).
2. **Ad/tracking endpoint filter (path + host)** — the notes site's 22 "endpoints" were all
   Google ad beacons (`/el/AGSK…`, `/getconfig/sodar`, `/pagead/ping`, `/socket.io/`).
   `isAppEndpoint` now filters ad/tracking PATHS and a known-ad-HOST denylist (the recorder
   now captures the request host). Notes behavioral **0 → 1.0**.
3. **Per-prop positional dominance guard** — a positional variant (`div.container:first-child
   h1 {white}`, learned from the home hero) was leaking onto the auth page's first-child
   container. A positional rule now keeps a differing prop only if its value DOMINATES the
   bucket (≥80%), measured per-prop (last-row cells share `border-bottom:none` but differ in
   width, so a whole-blob check would wrongly drop the legitimate `tr:last-child td` rule).

**New characterized gaps (next):**
- **Ad-injected DOM** (ins.adsbygoogle / `googlefcPresent` / `goog-rentry` iframes) inflates a
  site's golden structural count, flooring structural on ad-heavy sites. Filter known
  ad/iframe nodes in `pruneTree`/the structural grader the way analytics calls are filtered.
- **Bot-challenge pages** (openlibrary) — detect a captcha/verify-human interstitial during
  explore/capture and skip the site (or surface it) rather than capturing the challenge DOM.
- **Auth-walled apps** (the real notes app) — many app targets need login; the `login.js` +
  `--auth` path exists but wasn't wired for this batch.

## Run 9 — batch 3 (tables / Bootstrap / scale), more flywheel fixes (2026-06-29)

Batch 3 targeted server-rendered, framework-free pages (no SPA-routing noise) to surface
pure CSS/structure gaps: a Bootstrap album example, datatables.net, and Hacker News.

| Site | structural | style-token | behavioral | signal |
|---|---|---|---|---|
| **Bootstrap album** (the seed page) | **0.987** | 0.97 (→ 15 real misses) | 1.0 | clean card grid; SVG-noise fix below |
| Bootstrap docs pages (crawled) | 0.60–0.83 | 0.96 | 1.0 | sprawling docs DOMs don't one-shot |
| **datatables.net** | — | — | — | **2449 rules → 1.6MB brief** (scale, below) |
| **Hacker News** | root **0.111** | 0.95 | 1.0 | nested table-soup under-built (below) |

**Fixes shipped (each unit-tested):**
1. **SVG-noise exclusion** — `<svg>`/`<use>`/`<path>`… inherit typography + box props but render
   no text and aren't box-laid-out; the grader now skips those props for SVG-namespace tags
   (keeps `color`, which drives `currentColor` fill). Bootstrap album's misses dropped to a
   genuine font-inheritance residue.
2. **`/ads/` + Carbon/BuySellAds filter** — getbootstrap fires `/ads/viewable/x/…` ad-viewability
   beacons; added the `/ads/` path pattern + buysellads/carbonads/adzerk hosts. bootstrap
   endpoints 5 → 0.
3. **Brief CSS budgeting** — datatables recovered 2449 rules → a 1.6MB brief no agent can
   one-shot. Cap emitted CSS at 900 rules ranked by element frequency (derived rules inherit
   their base selector's frequency via a new `base` tag). Focused sites stay under the cap
   (fixture/HN/bootstrap unchanged); datatables CSS trimmed ~450KB.

**New characterized gaps (next):**
- **Skeleton under-conveys deeply-nested / alternating-row tables.** HN's front page (30 stories,
  198 links, 98 `<tr>`, 32 `<center>`) collapsed to `repeat ×3/×4` markers, so the builder made
  ~4 rows → structural 0.111. `treeToSkeleton`'s consecutive-run collapse misses non-adjacent
  repetition; needs repeat detection across alternating sibling patterns + skeleton budgeting
  for huge DOMs (the other half of the datatables scale issue — 615KB of skeletons).
- **Bootstrap base font 14px vs 16px** — a body/`:root` font-size the clone didn't inherit; the
  brief should pin the root font-size / box defaults explicitly.

## Run 10 — batch 4 (table-heavy sites) + the skeleton fixes (2026-06-29)

Batch 4 targeted table/list-heavy sites to exercise repeated-structure fidelity: Hacker
News, scrapethissite (250-country grid), webscraper.io e-commerce, iana.org reserved domains.

**The headline result: Hacker News structural 0.11 → 1.0 on all 6 screens** after the
skeleton fixes, and after a CSS-inline convergence pass HN grades **structural 1.0 /
behavioral 1.0 / style-token 0.975–0.981** — a near-clean clone of a live site.
**scrapethissite** (the 250-country grid) likewise grades **structural 1.0 / behavioral 1.0
on all 5 screens, style-token 0.978–1.0**, with one screen a full 3-layer clean pass — the
country grid (250 `.col-md-4.country` blocks) reproduced exactly from a single collapsed group.

**Three skeleton fixes (each unit-tested), all in `treeToSkeleton`:**
1. **Periodic group repetition** — collapse a repeating GROUP of P elements (period 1..8), not
   only consecutive identical singles. HN's `[story, subtext, spacer] × 30` table was being
   reported as `×3/×4`, so the clone built ~4 rows (structural 0.11). Now emits
   `repeat the next P elements as a group ×N`.
2. **Deep structural signature** — match repeated blocks by their WHOLE subtree shape, not the
   shallow top-tag. Without this the periodic collapse matched siblings that merely shared a tag
   and DROPPED the subtree holding the 30-row table (HN skeleton had 2 `<tr>`, no content).
3. **Content-modifier class normalization** — port the structural grader's BEM normalization
   (`flag-icon-us → flag-icon-*`, `badge-Active → badge-*`) into the signature, so 250 countries
   that differ only by a per-item identity class collapse to one group + a count. scrapethis
   brief 463 → 297KB; the countries now convey a single `×83` group.

Plus, **HN's style drop was a builder mistake, not a recovery gap** — the one-shot agent
decided HN's CSS was browser defaults and skipped inlining it; a one-line convergence message
(embed the CSS verbatim) lifted style-token 0.766 → 0.98.

**New characterized gaps (next):**
- **Skeleton budgeting for heterogeneous big tables.** iana's reserved-domain rows genuinely
  vary in structure (some have notes/links), so exact-deep-sig won't collapse them and the
  skeleton stays ~580KB. Needs either a *lenient* near-match collapse (group rows with the same
  tag-skeleton ignoring optional leaf children) or a hard skeleton size budget with a
  "+N more similar rows" note — the structural counterpart of the CSS budgeting.
- **One-shot builders sometimes skip inlining the CSS** on plain server-rendered sites — the
  brief should state, in the runnability rules, that the Compiled CSS MUST be embedded verbatim
  even when it looks default-ish.

## Run 11 — batch 5 (forms / news / semantic HTML), all three near-clean (2026-06-29)

Batch 5 stressed new surfaces: a Bootstrap CHECKOUT FORM, lite.cnn.com (minimal news list +
articles), and pico.sh (semantic-HTML site). **All three graded structural-pass + behavioral
1.0 with style-token in the high 0.9s** — the engine now handles forms, content lists, and
semantic markup near-cleanly out of the box.

| Site | structural | style-token | behavioral | signal |
|---|---|---|---|---|
| **Bootstrap checkout** (form) | **1.0** all 3 | 0.993 | 1.0 | form/select/radio recovered; `appearance` fix below |
| **lite.cnn.com** (news) | ~1.0 all 5 | 0.978–0.999 | 1.0 | 100 headline cards + article paragraphs reproduced exactly |
| **pico.sh** (semantic) | 0.94–1.0 all 5 | 0.989–0.999 | 1.0 | reCAPTCHA filter below; `+N more` budget markers reproduced |

**Two fixes (each unit-tested):**
1. **reCAPTCHA / WAA RPC filter** — pico's lone "endpoint" was `POST /$rpc/google.internal.
   waa.v1.Waa/GenerateIT` (Google bot-detection). Added `google.internal` / `recaptcha` /
   `$rpc` path patterns. pico endpoints 1 → 0, behavioral clean.
2. **`appearance` capture** — Bootstrap's checkout radios/checkboxes use `appearance:none` + an
   authored border; without capturing `appearance`, the recovered `.form-check-input` rule
   lacked it, so a clone applying a border to a NATIVE control was ignored (computed border
   0px). Adding `appearance` to STYLE_PROPS + EMIT_PROPS lets custom-styled checkboxes / radios
   / selects reproduce (the recovered rule now carries `appearance:none` + the 1px border).

After 5 batches (15 real sites), the residual style-token gap is consistently in the high 0.9s
and dominated by one-shot builder placement variance + a thin tail of deep contextual font
cascades — both of which the conformance loop converges. Structural and behavioral are clean or
near-clean across tables, lists, cards, forms, SPAs, and semantic HTML.

## Run 12 — batch 6 (code blocks / Tailwind / kitchen-sink HTML) (2026-06-29)

Batch 6 stressed three new surfaces: prismjs.com (syntax-highlighted code), hyperui.dev
(Tailwind atomic classes), simplecss.org/demo (every HTML element).

| Site | structural | style-token | behavioral | signal |
|---|---|---|---|---|
| **simplecss demo** (kitchen-sink) | **1.0** all 5 | 0.99–0.996 | 1.0 | broad element coverage, near-clean |
| **hyperui** (Tailwind) | 0.96–1.0 all 4 | **0.84 → 0.999** (escape fix) | 1.0 | special-char-class fix; one screen fully clean |
| **prismjs** (code) | mixed | 0.93–0.98 | mixed | the cloneability LIMIT (below) |

**Three fixes (each unit-tested):**
1. **Leaf-run skeleton budget** — syntax-highlighted code produces thousands of leaf
   `<span class="token TYPE">` with VARYING type classes; they neither collapse nor hit the
   same-shallow-sig budget. A run of ≥20 leaf siblings is now bounded to a few reps + a count
   (prism brief 1117 → 771KB). The marker also CAPS the suggested reproduction count (~30, not
   all N) so a builder doesn't recreate a pathological 21k-node page.
2. **CSS-escape special-char classes** — Tailwind classes (`bg-white/85`, `hover:opacity-80`,
   `[&_.ea-body]:flex`) made the compiled selector INVALID CSS (`.bg-white/85 {…}`), so the
   rule silently never applied and hyperui's component pages rendered DEFAULT styles
   (style-token ~0.84). Escaping `[^\w-]` in each class token when building `qsel`/`ctxSel`
   makes the emitted selectors valid; the HTML class attribute still uses the raw names.
3. **reCAPTCHA/WAA + appearance** (carried from batch 5) continue to hold.

**The cloneability limit (prismjs).** A page with **21,491 token spans** is pathological:
faithful reproduction makes a DOM so heavy the clone screenshot capture crashes
("Protocol error"), while a bounded clone mismatches the structural node count. Syntax-
highlighted pages at that scale sit at the edge of what one-shot cloning can do cleanly; the
leaf-budget + marker-cap keep the brief and clone bounded, trading exact token count (not a
meaningful signal for placeholder code) for a runnable, gradeable clone.

## Run 13 — batch 7 (data-grid / calendar / dashboard) (2026-06-30)

Batch 7 targeted interactive-app surfaces: tabulator.info (data-grid), fullcalendar.io
(calendar grid), blocks.tremor.so (Tailwind dashboard). gov.uk was attempted but bot-blocked
the headless browser (all probes timed out — like openlibrary; dropped).

| Site | structural | style-token | behavioral | signal |
|---|---|---|---|---|
| **fullcalendar** (calendar) | **1.0** all 4 | 0.96–0.975 | 1.0 | 6×7 day grid + events reproduced; near-clean |
| **tabulator** (data-grid) | docs/news 0.93–0.97; examples **0.60** | 0.84–0.96 | 1.0 | normal pages clean; the virtual grid is scale-limited |
| **tremor** (Tailwind dashboard) | 0.97 (block pages) | **0.998–0.999** | **1.0** | RSC-prefetch fix → behavioral clean; near-clean Tailwind |

**Fix shipped (unit-tested):**
- **Framework RSC / navigation-prefetch filter** — tremor's 13 "endpoints" were all Next.js
  RSC route-prefetches (`?_rsc=`, `text/x-component`, no body) — the framework prefetching
  page payloads for `<Link>` targets, NOT app API. A static clone never fires them, flooring
  behavioral. Added `isDataEndpoint` (infer.js): drop `x-component`/`text-html`/`text-plain`/
  `?_rsc=` document navigations, keep JSON/data calls; wired into the API contract, the
  per-screen call list, and the behavioral grader. tremor endpoints 13 → 0.

**Scale tension reconfirmed (tabulator data-grid).** The examples page's virtual grid carries
**1086 SVG icons / 221 spans**; the skeleton budgets them (bounded brief) but a faithful clone
can't reproduce ~1086 icons without a pathological page, so structural drops (0.60) — the same
trade-off as prismjs's 21k tokens. Icon-heavy virtualized grids are the current cloneability
ceiling; ordinary pages on the same site (docs, news) clone cleanly (0.93–0.97).

## Done since v1

- **Login pre-step** (`login.js`) — performs the login once and saves the authenticated
  storage state; `explore`/`capture` consume it via `--auth`, `explore` seeds the
  authenticated landing via `--seed`. Proven on Swag Labs (Run 3).
- **Click-driven navigation discovery** (`explore.js --click-nav`) — for SPAs that
  navigate via JS onclick (no href). Samples one candidate per component signature
  (anchors with `href="#"`, role=link/button, onclick, non-form buttons), denylists
  destructive actions (esp. logout), and clicks each in its OWN auth-seeded throwaway
  context (so a stray logout/mutation can't corrupt the crawl). If a click lands on a new
  addressable route, it's enqueued as a normal goto probe. On Swag Labs it auto-mapped
  `inventory → inventory-item → cart → checkout-step-one` end to end, behind the login,
  with NO hand-seeded routes — going deeper than the earlier hand-seeded plan.
  - Two bugs found + fixed during this run: (1) click-probes must be context-isolated or
    a logout leaks and logs the whole crawl out; (2) the frequency id-slot heuristic must
    skip the first path segment, else distinct top-level pages (`inventory.html`,
    `cart.html`, …) wrongly collapse to one `/:item` template.
