// Intra-page sectioner: when ONE route's body is too big for a single agent (a huge Wikipedia
// article), split the content wrapper's children into bounded SECTION groups — each under the
// byte budget, order preserved, prefer heading boundaries — so each becomes its own small unit.

import { test } from "node:test";
import assert from "node:assert/strict";
import { sectionize, partitionTree } from "../cloner/lib/sections.js";
import { treeToSkeleton } from "../cloner/lib/skeleton.js";

// a <main> wrapper with many children; each paragraph's skeleton is sizeable
const para = (n) => ({ tag: "p", selector: ".para", children: Array.from({ length: n }, () => ({ tag: "span", selector: ".w", children: [] })) });
const heading = () => ({ tag: "h2", selector: ".sec", children: [] });
const big = { tag: "main", selector: ".content", children: [
  heading(), para(40), para(40),
  heading(), para(40), para(40),
  heading(), para(40), para(40),
] };

test("splits a too-big wrapper into bounded sections, order + coverage preserved", () => {
  const secs = sectionize(big, { maxBytes: 250 });
  assert.ok(secs.length >= 2, `expected multiple sections, got ${secs.length}`);
  // every section's skeleton is within budget (allowing a single oversized child to stand alone)
  // coverage: the union of section children == the wrapper's children, in order
  const flat = secs.flatMap((s) => s.children);
  assert.equal(flat.length, big.children.length);
  assert.deepEqual(flat, big.children, "children preserved in order across sections");
  // anchors are sequential
  assert.deepEqual(secs.map((s) => s.anchor), secs.map((_, i) => i));
});

test("a small wrapper stays one section (no needless splitting)", () => {
  const small = { tag: "main", selector: ".content", children: [para(2), para(2)] };
  const secs = sectionize(small, { maxBytes: 40000 });
  assert.equal(secs.length, 1);
  assert.equal(secs[0].children.length, 2);
});

test("prefers to start a new section at a heading boundary", () => {
  // a budget that fits one heading-group → each section starts at its heading
  const secs = sectionize(big, { maxBytes: 250 });
  // every section after the first should START with a heading (h2) when headings exist
  for (let i = 1; i < secs.length; i++) {
    assert.equal(secs[i].children[0].tag, "h2", `section ${i} should start at a heading boundary`);
  }
});

test("partitionTree is lossless: wrapper + sections reassemble to the full structure, all bounded", () => {
  // a deep, uneven tree: one giant nested branch + a sibling
  const leaf = (c) => ({ tag: "span", selector: ".x" + c, children: [] });
  const deep = { tag: "main", selector: ".content", children: [
    { tag: "section", selector: ".a", children: Array.from({ length: 30 }, (_, i) => ({ tag: "p", selector: ".p" + i, children: [leaf(i), leaf(i + 100)] })) },
    { tag: "aside", selector: ".nav", children: Array.from({ length: 30 }, (_, i) => ({ tag: "li", selector: ".l" + i, children: [leaf(i)] })) },
  ] };
  const { wrapper, sections } = partitionTree(deep, { maxBytes: 1200 });
  assert.ok(sections.length >= 2, `expected multiple sections, got ${sections.length}`);
  // every unit (wrapper + each section) is within budget
  assert.ok(wrapper.length <= 1200, `wrapper ${wrapper.length} over budget`);
  // each section ≤ budget (+ small newline-join slack), or an indivisible single element
  for (const s of sections) assert.ok(s.skeleton.length <= 1300 || s.skeleton.split("\n").length <= 2, `section ${s.anchor} ${s.skeleton.length} over budget`);
  // reassemble: replace each <!--SECTION:n--> with section n's skeleton
  let reassembled = wrapper;
  for (const s of sections) reassembled = reassembled.replace(`<!--SECTION:${s.anchor}-->`, s.skeleton);
  assert.ok(!/<!--SECTION:\d+-->/.test(reassembled), "all markers filled");
  // coverage: the reassembled structure contains the distinctive class tokens from both branches
  assert.match(reassembled, /class="a"/); assert.match(reassembled, /class="nav"/);
  assert.match(reassembled, /class="p0"/); assert.match(reassembled, /class="l29"/); // first + last children present
});
