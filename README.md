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
  cloner/         M0 capture harness + M1 CloneSpec/ConformanceSuite emitter   (todo)
  checker/        M3 Conformance Checker + M4 loop                              (todo)
  captures/       on-disk capture artifacts (gitignored)                       (todo)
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
