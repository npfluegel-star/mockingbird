# Mockingbird — scope & charter (reverse-engineering REFERENCE engine)

## What this is
Mockingbird is a **reverse-engineering reference engine**. It observes a live web app the way a
painter uses a reference photo or a puzzle-solver looks at the box: to understand **structure and
behavior** well enough to build your **own** functionally-similar implementation. It is a
comprehension + reconstruction tool, **not a copier**.

## What it recovers (the reference)
- **Frontend:** the STRUCTURE (tags/classes/hierarchy), layout, and recovered STYLE TOKENS of each
  screen — with all text/content regenerated as placeholders.
- **Backend:** the BEHAVIOR — the API contract, and the business rules recovered by observation/
  probing (required/enum/FK/unique/computed, state-transitions, cross-field rules, RBAC,
  pagination/sort, aggregates, cross-resource side-effects) — compiled into a real, deployable,
  rule-enforcing backend of **your own** code.

## What it must NOT do (the line — baked into code, `cloner/lib/guardrails.js`)
- **Never copy protected expression:** no source code, no design-asset binaries (images/fonts/
  logos), no verbatim copy/content, no branding. Output is IP-clean by construction (structure +
  behavior + tokens; text regenerated).
- **Never take the site's DATA** (rows/records). Contracts and shapes only — never the "data moat".
- **Never write to a site you don't own.** Third-party hosts are **read-only observation**;
  deep write-probing (which is how rules are recovered) runs ONLY against instances you own /
  have a trial on / explicitly `--authorized` (`enforceSafety` + `isOwnedHost`).
- **Respect robots.txt** (Disallow + Crawl-delay) and a politeness rate-limit floor
  (`cloner/lib/robots.js`, `MIN_THROTTLE_MS`).
- Every run writes a **SAFETY manifest** (`SAFETY.json`/`SAFETY.md`) recording mode (read-only vs
  owned-deep), robots posture, throttle, and the IP-clean contract — so each run is auditable.

## Two modes
1. **Reference mode (any real site, default):** read-only. Crawl the frontend + observe the read
   API → an IP-clean reference spec + a browsable structural clone. Recovers *shape*, not *rules*
   (rules need writes). Safe on real production sites.
2. **Deep mode (only on an instance you OWN / trial / self-host):** the full active probe battery +
   the deterministic backend compiler → a graded, deployable backend that enforces the recovered
   rules. This is where the full behavior is cracked.

## Known limitations (honest)
- **Per-row heterogeneous shapes.** Real APIs omit *absent* optional fields per row (not null — the
  key is simply absent), at every nesting level (e.g. tvmaze `_links.nextepisode` only on running
  shows). A differently-sorted list can therefore expose a different first-element shape.
  Reproducing that *exact* per-row/nested presence would require copying the actual data — which we
  deliberately don't (IP-clean). We recover the shape faithfully from a representative row; the
  residual (one grader probe on highly heterogeneous collections, e.g. thecatapi ~0.92) is left
  documented rather than closed by copying data. (A union-based grader was tried and reverted — it
  destabilized homogeneous cases more than it helped.)
- **Bot-blocked hosts.** Cloudflare/rate-limit walls (spacex 525, artic 403) refuse automated GETs
  outright — nothing to recover.
- **Read-only rules.** On a third-party site the business RULES (validation/workflows/RBAC) aren't
  recovered — those need writes, which run only on instances you own (deep mode).

## Legal posture (not legal advice)
Reimplementing *functionality/behavior* with your own code/design/content/brand is broadly lawful
(clean-room reimplementation). The risk is in copying *expression*, taking *data*, infringing
*trademark*, or *unauthorized access*. The guardrails above keep runs on the safe side by default;
for a real product, have an IP/tech lawyer review the specific target's ToS and your process.
