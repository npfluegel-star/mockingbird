// Ad / consent DOM (ins.adsbygoogle, aswift_/googlefcPresent iframes, goog-rentry blocks)
// is injected by third-party scripts, varies run-to-run, and a clone never reproduces it —
// so it must be stripped from captured trees before structural/style grading and recovery,
// or it floors structural on ad-heavy sites. Pure tree function; applied to golden + clone.

import { test } from "node:test";
import assert from "node:assert/strict";
import { stripAdNodes, isAdNode } from "../cloner/lib/styles.js";

const n = (tag, opts = {}, children = []) => ({ tag, id: opts.id || null, classes: opts.classes || [], children });

test("isAdNode flags ad/consent containers, iframes, and <ins>", () => {
  assert.equal(isAdNode(n("ins", { classes: ["adsbygoogle"] })), true);
  assert.equal(isAdNode(n("ins", {})), true); // <ins> is effectively ads-only in app UIs
  assert.equal(isAdNode(n("iframe", { id: "aswift_3" })), true);
  assert.equal(isAdNode(n("iframe", { id: "googlefcPresent" })), true);
  assert.equal(isAdNode(n("div", { classes: ["goog-rentry"] })), true);
  assert.equal(isAdNode(n("div", { classes: ["google-auto-placed"] })), true);
  // legit app nodes are NOT flagged
  assert.equal(isAdNode(n("div", { classes: ["article-meta"] })), false);
  assert.equal(isAdNode(n("table", {})), false);
  assert.equal(isAdNode(n("iframe", { id: "video-player" })), false); // a non-ad iframe stays
});

test("stripAdNodes removes ad subtrees, keeps app content", () => {
  const tree = n("body", {}, [
    n("div", { classes: ["content"] }, [n("p", {})]),
    n("ins", { classes: ["adsbygoogle"] }, [n("iframe", { id: "aswift_1" })]),
    n("iframe", { id: "googlefcPresent" }),
    n("div", { classes: ["goog-rentry"] }, [n("span", {})]),
  ]);
  const out = stripAdNodes(tree);
  assert.equal(out.children.length, 1, "only the .content div should remain");
  assert.equal(out.children[0].classes[0], "content");
  // and it's a copy — original is untouched
  assert.equal(tree.children.length, 4);
});
