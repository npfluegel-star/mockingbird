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

test("observe inference tolerates malformed/empty network", () => {
  assert.deepEqual(inferSeedState([]).collections, []);
  assert.deepEqual(inferSeedState([{ method: "GET", status: 200, url: "/x" }]).collections, []); // no body
  assert.deepEqual(inferValidation([{ status: 422, url: "/x" }], []).endpoints, []); // no body
});
