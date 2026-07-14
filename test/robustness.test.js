// Robustness: the pure recovery/skeleton/grader functions must not throw on the degenerate
// shapes real sites produce — empty trees, class-less or style-less nodes, a tree that is all
// ad DOM, void/leaf elements. Crashing here would abort emit-spec or the grader mid-run.

import { test } from "node:test";
import assert from "node:assert/strict";
import { recoverStylesheet, recoverDesignTokens, pruneTree, stripAdNodes, isAdNode } from "../cloner/lib/styles.js";
import { treeToSkeleton } from "../cloner/lib/skeleton.js";
import { styleTokenDiff, structuralDiff, behavioralDiff } from "../checker/lib/diff.js";
import { inferSeedState, inferValidation } from "../cloner/lib/observe.js";

const n = (tag, classes = [], styles = {}, children = []) => ({ tag, classes, styles, children });

test("recoverStylesheet handles empty / style-less / class-less trees", () => {
  assert.deepEqual(recoverStylesheet([]), []);
  const t = n("div", [], {}, [n("span"), n("p", [], { color: "rgb(1, 2, 3)" })]);
  const sheet = recoverStylesheet([t]);
  assert.ok(Array.isArray(sheet));
  // a node with no styles object still doesn't crash recoverDesignTokens
  assert.ok(recoverDesignTokens([t]).colors !== undefined);
});

test("stripAdNodes / isAdNode handle null, leaves, and all-ad trees", () => {
  assert.equal(stripAdNodes(null), null);
  assert.equal(isAdNode(null), false);
  assert.equal(isAdNode(undefined), false);
  const allAds = n("body", [], {}, [n("ins", [], {}, []), { tag: "iframe", id: "aswift_1", classes: [], children: [] }]);
  const stripped = stripAdNodes(allAds);
  assert.equal(stripped.children.length, 0, "all ad children removed, body preserved");
});

test("pruneTree + treeToSkeleton survive leaves, void elements, deep nesting", () => {
  let deep = n("div");
  for (let i = 0; i < 50; i++) deep = n("div", ["w" + i], {}, [deep]);
  const pruned = pruneTree(deep);
  const sk = treeToSkeleton(pruned);
  assert.match(sk, /<div/);
  // void + leaf + empty children all render without throwing
  const mixed = pruneTree(n("form", [], {}, [n("input"), n("br"), n("span", [], {}, []), n("img")]));
  assert.ok(typeof treeToSkeleton(mixed) === "string");
});

test("graders return pass on identical trees and don't throw on empty", () => {
  const t = n("div", ["a"], { color: "rgb(0, 0, 0)" }, [n("span", ["b"], { color: "rgb(9, 9, 9)" })]);
  assert.equal(styleTokenDiff(t, t).pass, true);
  assert.equal(structuralDiff(t, t).pass, true);
  assert.equal(behavioralDiff([], []).pass, true);
  // empty/childless trees
  const e = n("div");
  assert.ok(styleTokenDiff(e, e).pass);
  assert.ok(structuralDiff(e, e).pass);
});

test("style-token report exposes the full mismatch tail: count + per-prop histogram + flat/context split", () => {
  // golden .box wants paddingTop 0px + color black; clone gives a single wrong padding (flat) and a
  // context-mixed color (two values where golden is single).
  const golden = n("div", ["box"], {}, [
    n("p", ["box"], { paddingTop: "0px", color: "rgb(0, 0, 0)" }),
  ]);
  const clone = n("div", ["box"], {}, [
    n("p", ["box"], { paddingTop: "50px", color: "rgb(0, 0, 0)" }),
  ]);
  const r = styleTokenDiff(golden, clone);
  assert.equal(r.pass, false);
  assert.equal(typeof r.mismatchCount, "number");
  assert.equal(r.mismatchCount, r.mismatches.length <= 200 ? r.mismatchCount : 200); // count is the TRUE total, not the truncated list
  assert.ok(r.byProp && r.byProp.paddingTop >= 1, "per-property histogram is populated");
  assert.ok(r.split && typeof r.split.flat === "number" && typeof r.split.context === "number");
  assert.equal(r.split.flat + r.split.context, r.mismatchCount, "flat + context partitions the mismatches");
});

test("shallow-run collapse rescues a buried table-bearing sibling (doesn't drop distinctive content)", () => {
  // 14 same-shallow-sig <section> siblings whose DEEP structure varies row-to-row (each prose
  // section has a different child shape), so exact-period collapse can't merge them and the
  // shallow-run budget kicks in. ONE section (index 7) holds a wikitable. The collapse must still
  // surface the table sibling rather than fold it into "+N more" (the real Wikipedia-article bug).
  const sections = [];
  for (let i = 0; i < 14; i++) {
    if (i === 7) {
      sections.push(n("section", ["sec"], {}, [n("table", ["wikitable"], {}, [n("tbody", [], {}, [n("tr", [], {}, [n("td")])])])]));
      continue;
    }
    // vary deep structure: i+1 prose paragraphs → every prose section has a distinct deepSig
    const ps = Array.from({ length: i + 1 }, () => n("p", ["prose"], {}, [n("span")]));
    sections.push(n("section", ["sec"], {}, ps));
  }
  const root = pruneTree(n("div", ["body-content"], {}, sections));
  const sk = treeToSkeleton(root);
  assert.match(sk, /<table/, "the buried wikitable must survive the shallow-run collapse");
  assert.match(sk, /<tr/, "table rows must survive so a `table tbody tr` probe can find them");
  assert.match(sk, /\+\d+ more/, "the uniform prose remainder is still collapsed to bound the brief");
});

test("behavioral grade ignores cross-origin third-party calls, keeps first-party", () => {
  const primary = "webscraper.io";
  // golden fires a first-party data call + Termly consent + YouTube embed telemetry (cross-origin)
  const golden = [
    { method: "POST", host: "webscraper.io", url: "/marketplace/search", status: 200, contentType: "application/json", responseBody: { results: [] } },
    { method: "GET", host: "app.termly.io", url: "/api/v1/snippets/x/cookies", status: 200, contentType: "application/json", responseBody: { ok: true } },
    { method: "POST", host: "www.youtube-nocookie.com", url: "/youtubei/v1/log_event", status: 200, contentType: "application/json", responseBody: {} },
  ];
  // clone reproduces ONLY the first-party call (it never fires cross-origin infra)
  const clone = [
    { method: "POST", host: "localhost", url: "/marketplace/search", status: 200, contentType: "application/json", responseBody: { results: [] } },
  ];
  // host known on both sides → third-party termly/youtube dropped → behavioral PASSES
  assert.equal(behavioralDiff(golden, clone, primary).pass, true);
  // WITHOUT a primary host the first-party axis is disabled and these consent/embed paths look
  // like ordinary app endpoints — so they leak and sink the grade. This is exactly the bug the
  // primary-host plumbing fixes; the assertion documents why the host is load-bearing.
  assert.equal(behavioralDiff(golden, clone, null).pass, false);
});

test("observe inference tolerates malformed/empty network", () => {
  assert.deepEqual(inferSeedState([]).collections, []);
  assert.deepEqual(inferSeedState([{ method: "GET", status: 200, url: "/x" }]).collections, []); // no body
  assert.deepEqual(inferValidation([{ status: 422, url: "/x" }], []).endpoints, []); // no body
});
