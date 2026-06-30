// Regression for the saucedemo auth-tier gap: a behavioral selectOption("za") probe timed out
// because the clone's <select> reproduced option COUNT but not the option VALUES. The value must
// survive capture → pruneTree → skeleton, and distinct-value options must NOT collapse into one.

import { test } from "node:test";
import assert from "node:assert/strict";
import { pruneTree } from "../cloner/lib/styles.js";
import { treeToSkeleton } from "../cloner/lib/skeleton.js";

const opt = (value, label) => ({ tag: "option", classes: [], styles: {}, value, text: label, children: [] });
const select = {
  tag: "select", classes: ["product_sort_container"], styles: {},
  children: [opt("az", "Name (A to Z)"), opt("za", "Name (Z to A)"), opt("lohi", "Price (low to high)"), opt("hihi", "Price (high to low)")],
};

test("pruneTree preserves form-control values", () => {
  const pruned = pruneTree(select);
  assert.deepEqual(pruned.children.map((c) => c.value), ["az", "za", "lohi", "hihi"]);
});

test("skeleton emits every distinct option value (no collapse swallowing them)", () => {
  const skel = treeToSkeleton(pruneTree(select));
  for (const v of ["az", "za", "lohi", "hihi"]) assert.match(skel, new RegExp(`value="${v}"`), `expected value="${v}" in skeleton`);
  assert.ok(!/repeat .*×/.test(skel), `distinct-value options must not collapse:\n${skel}`);
});
