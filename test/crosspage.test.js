// Cross-page consistency grading: on a multi-page clone the shared shell (header/nav/footer)
// must be STRUCTURALLY IDENTICAL on every route, and every discovered route must have a screen.
// This is the multi-page invariant the per-route 5-layer grader can't see (it grades one route
// at a time). Built on layout.extractSharedShell.

import { test } from "node:test";
import assert from "node:assert/strict";
import { gradeCrossPage } from "../checker/lib/crosspage.js";

const header = () => ({ tag: "header", selector: ".site-header", children: [{ tag: "nav", selector: ".nav", children: [] }] });
const footer = () => ({ tag: "footer", selector: ".site-footer", children: [] });
const screen = (main, { hdr = header } = {}) => ({ tag: "body", selector: ".app", children: [hdr(), { tag: "main", selector: main, children: [] }, footer()] });

const golden = [screen(".home"), screen(".list"), screen(".detail")];

test("a clone with an identical shell on every route passes", () => {
  const clone = [screen(".home"), screen(".list"), screen(".detail")];
  const r = gradeCrossPage(golden, clone, { routes: ["/", "/list", "/detail"] });
  assert.equal(r.pass, true, JSON.stringify(r.failures));
  assert.ok(r.shellRegions >= 2); // header + footer
});

test("a clone whose nav differs on one route fails with a named shell-inconsistency", () => {
  const brokenHeader = () => ({ tag: "header", selector: ".site-header", children: [{ tag: "nav", selector: ".nav-DIFFERENT", children: [] }] });
  const clone = [screen(".home"), screen(".list", { hdr: brokenHeader }), screen(".detail")];
  const r = gradeCrossPage(golden, clone, { routes: ["/", "/list", "/detail"] });
  assert.equal(r.pass, false);
  assert.ok(r.failures.some((f) => f.kind === "shell-inconsistent" && f.role === "header"), JSON.stringify(r.failures));
});

test("a discovered route with no clone screen is flagged", () => {
  const clone = [screen(".home"), screen(".list")]; // missing /detail
  const r = gradeCrossPage(golden, clone, { routes: ["/", "/list", "/detail"] });
  assert.equal(r.pass, false);
  assert.ok(r.failures.some((f) => f.kind === "route-uncovered"), JSON.stringify(r.failures));
});

test("a legitimately shell-less route (auth/error page) is NOT a false positive", () => {
  // a bare page with no header/footer — the GOLDEN also lacks the shell here
  const bare = { tag: "body", selector: ".app", children: [{ tag: "main", selector: ".auth", children: [] }] };
  const goldenWithBare = [screen(".home"), screen(".list"), bare];
  const cloneWithBare = [screen(".home"), screen(".list"), bare]; // clone faithfully omits the shell too
  const r = gradeCrossPage(goldenWithBare, cloneWithBare, { routes: ["/", "/list", "/auth"] });
  assert.equal(r.pass, true, `shell-less route must not be penalized; got ${JSON.stringify(r.failures)}`);
});

test("a clone that DROPS a shell the golden shows on that route fails", () => {
  const bare = { tag: "body", selector: ".app", children: [{ tag: "main", selector: ".x", children: [] }] };
  const r = gradeCrossPage([screen(".home"), screen(".list")], [screen(".home"), bare], { routes: ["/", "/list"] });
  assert.equal(r.pass, false);
  assert.ok(r.failures.some((f) => f.kind === "shell-inconsistent" && f.droppedOn === 1), JSON.stringify(r.failures));
});
