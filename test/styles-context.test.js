// Regression for the books.toscrape gap: a class (.box / .page_inner) whose DESIGN styles depend
// on a discriminating ancestor (.head transparent vs .body white-card) must yield a contextual
// rule — even when per-screen GEOMETRY (width/height) varies. The variable geometry must NOT
// fragment the context buckets and suppress the discriminating-ancestor rule.

import { test } from "node:test";
import assert from "node:assert/strict";
import { recoverStylesheet } from "../cloner/lib/styles.js";

// a .box under .head is transparent; under .body it's a white card; width/height vary per screen
// faithful to books.toscrape: the HEAD box is stable across pages (→ the dominant base), the
// BODY card varies in height per page's content (→ fragments into distinct geometric sigs).
const box = (ctx, screen) => ({
  tag: "div", classes: ["box"], children: [],
  styles: ctx === "head"
    ? { backgroundColor: "rgba(0, 0, 0, 0)", paddingTop: "10px", boxShadow: "none", width: "1070px", height: "129px" }
    : { backgroundColor: "rgb(255, 255, 255)", paddingTop: "30px", boxShadow: "rgba(0,0,0,0.15) 0px 1px 2px", width: "1010px", height: 500 * screen + "px" },
});
// box is wrapped in an identically-named `.wrap` in BOTH contexts, so POSITION can't tell them
// apart (each is the only child of a `div.wrap`); only the grandparent class (.head vs .body)
// discriminates — isolating the ancestor-context path.
const section = (ctx, n) => ({ tag: "div", classes: [ctx], styles: {}, children: [{ tag: "div", classes: ["wrap"], styles: {}, children: [box(ctx, n)] }] });
const screen = (n) => ({ tag: "body", classes: ["app"], styles: {}, children: [section("head", n), section("body", n)] });
const trees = [screen(1), screen(2), screen(3)];

test("recovers an ancestor-context rule for design styles despite per-screen geometry variance", () => {
  const rules = recoverStylesheet(trees);
  // a contextual rule = a multi-part selector ("<ctx> div.box") carrying a backgroundColor diff
  const ctxRule = rules.find((r) => /\s/.test(r.selector) && /\bbox\b/.test(r.selector) && r.styles && r.styles.backgroundColor);
  assert.ok(ctxRule, `expected a context rule distinguishing .head/.body .box, got selectors: ${rules.map((r) => r.selector).join(" | ")}`);
  // the white-card context must be recovered SOMEWHERE (base rule or context rule), not dropped
  const whiteSomewhere = rules.some((r) => r.styles && r.styles.backgroundColor === "rgb(255, 255, 255)") ;
  assert.ok(whiteSomewhere, "the white-card background must be recovered, not collapsed away");
});
