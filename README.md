# Mockingbird

Observation-driven app cloner with a **conformance loop**. Point it at a running app,
let it observe the app from the outside (never its source), and it produces a structured
**CloneSpec + ConformanceSuite**. The user's existing `cub` autonomous-build stack turns
that spec into a working clone, and a **Conformance Checker** re-grades the clone against
the captured original — feeding failures back to cub until it converges.

The captured original behavior **is the test oracle**: "done" is measured against
reality, not self-judged by a model.

See the design: `~/.claude/plans/ok-i-have-an-hazy-owl.md`

## Layout

```
mockingbird/
  fixture/        v1 clean-room target — a 3-screen CRUD SPA we clone (the oracle)
  cloner/         explore.js (M5 auto-explorer) · capture.js (M0) · emit-spec.js (M1)
  checker/        M3 Conformance Checker + M4 fix-task emitter
  scripts/        conform.sh — the acceptance gate (cub's definition of done)
  clonespec/      generated CloneSpec + ConformanceSuite + build brief (handoff to cub)
  clone/          the generated clone (built by cub from the spec only)
  captures/       capture artifacts; only captures/original (golden oracle) is committed
  docs/           limitations-plan.md — visual style-token + coverage roadmap
```

## End-to-end pipeline

```
explore (M5) ──plan──► capture (M0) ──► emit-spec (M1) ──CloneSpec──► cub build (M2)
                                                                          │ clone/
                                                                          ▼
                              9/9 ✅ ◄── conform.sh = Conformance Checker (M3/M4)
                                          structural + pixel-visual + behavioral
```

```
# auto-discover a probe plan, capture it, emit the spec
node cloner/explore.js   --base http://localhost:4173 --out cloner/plans/fixture-auto.json
node cloner/capture.js   --plan cloner/plans/fixture-auto.json --label original
node cloner/emit-spec.js --capture captures/original --out clonespec
# cub builds clone/ from clonespec, then the acceptance gate grades it against the oracle
bash scripts/conform.sh        # exit 0 ⇔ every probe conforms
```

## Scope & posture

- Reproduce **functionality, workflows, data models** — treat verbatim branding/logos/
  copy/proprietary content as *reference to regenerate*, never to ship byte-for-byte.
- Explorer is **read-mostly**; state-changing actions require an explicit allowlist.
- Respect target friction (rate limits, bot detection) — throttle and degrade.

## V1 milestones

- **M0** capture harness · **M1** CloneSpec emitter · **M2** cub handoff ·
  **M3** Conformance Checker · **M4** close the loop (the thesis).

## Quick start (fixture)

```
node fixture/server.js        # serves http://localhost:4173
```
