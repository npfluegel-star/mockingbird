# Roadmap (paused here — pick up later)

Mockingbird observes a running app from the outside and produces a **CloneSpec +
ConformanceSuite**, which cub turns into a working clone, graded against the original as
the oracle on five layers (structural · style-token · pixel-visual · region-visual ·
behavioral). It has been proven end-to-end on real sites up to a Cloudflare-protected
**Angular SPA + REST API** (`docs/real-site-runs.md`, Run 6), with a content-free
**capability matrix** (`docs/capability-matrix.md`).

Posture (unchanged across all phases): only targets we're authorized to automate; clones
regenerate **placeholder content** (recreate structure + behavior, never republish a
site's content); captures/sessions stay out of git.

## Phase 1 — Push more sites through (breadth)

Keep widening the capability matrix on diverse, authorized targets, fixing what each
catches. Concrete near-term items:
- **Swag Labs multi-step checkout (A3)** — hand-seeded workflow probe to demonstrate
  capture+conform of a several-step flow (the one roster item left).
- **Auto-discovery of deep multi-step workflows** (wizards/checkout beyond one click).
- **Non-modal non-URL state** (tabs/accordions without a dialog role).
- Per-site performance on heavy SPAs (demoblaze's full click-nav crawl still exceeds the
  scoreboard's 150s budget — parallelize/bound click-probes further).

## Phase 2 — From CAPTURING to CREATING (the bigger shift)

Today the loop *captures* an app and cub *rebuilds a faithful clone*. Next is making
**creation** first-class:
- **One-command pipeline** — `mockingbird <url>` that runs explore → capture → emit-spec →
  build → conform end-to-end and reports conformance, instead of the current multi-step
  invocation.
- **Generate a real runnable app**, not just a static look-alike: stand up the recovered
  **data model + API contract** as an actual backend (CRUD over the recovered entities)
  with the recovered UI on top — a working product seeded with placeholder data, that a
  human then points at real data. The fixture↔clone loop already proves the data-model +
  API + UI round-trip; this generalizes it into a generator.
- **Fidelity iteration to convergence** — drive visual/region closer when the *same*
  content is intended (vs. the deliberate placeholder divergence), using the region-diff
  localizer to target fixes.
- **Spec as the durable artifact** — treat the CloneSpec as an editable source of truth a
  human can tweak (rename entities, adjust fields) before regenerating.

## Phase 3 — Premium / commercial software

Apply the matured pipeline to premium SaaS — **only where we have legitimate access and
authorization** (our own seats, sanctioned trials, or explicit permission). The thesis
holds best for point-solution SaaS that is essentially a nice UI over CRUD + workflow
(no proprietary model / data moat / network effects). Recreate **capability**, regenerate
content and branding; never ship a verbatim forgery.

## Where to resume

- Code: `cloner/` (explore, capture, emit-spec, login, scoreboard), `checker/` (5-layer
  grade + oracle guard), `scripts/` (conform gates), `fixture/` (clean-room oracle).
- State: fixture is the regression anchor (12 probes, conform 12/12 five-layer + oracle
  gate). Real-site captures/clones live in a scratchpad (out of git) by design.
- Start Phase 1 with the Swag Labs A3 workflow probe; start Phase 2 with the one-command
  pipeline wrapper.
