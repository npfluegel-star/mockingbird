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

## What the two runs together established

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

- **Login pre-step** for auth-gated apps (the `--auth` storage-state hook is stubbed) —
  needed for SPA demos like a logged-in product store.
- **Region-aware visual diff** to localize layout breaks (noted in limitations-plan.md).
