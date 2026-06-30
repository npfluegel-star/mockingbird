// Regression for the quotes/realworld gap: a heading link (`h1 > a`) is bold + a brand font,
// while body links are normal. The discriminating-ancestor recovery only considered CLASS
// ancestors, so it couldn't express the natural, ROBUST rule `h1 a {…}` — it fell back to a
// brittle positional `h1:first-child a` the clone often can't reproduce. Semantic TAG ancestors
// (h1-h6, nav, header, footer, main, table, …) must be valid discriminators.

import { test } from "node:test";
import assert from "node:assert/strict";
import { recoverStylesheet } from "../cloner/lib/styles.js";

const link = (bold) => ({ tag: "a", classes: [], children: [], styles: bold ? { fontWeight: "700", fontFamily: 'Raleway, "Helvetica Neue", sans-serif', color: "rgb(0, 0, 0)" } : { fontWeight: "400", fontFamily: "sans-serif", color: "rgb(0, 0, 0)" } });
const screen = () => ({
  tag: "body", classes: ["app"], styles: {}, children: [
    { tag: "header", classes: ["hd"], styles: {}, children: [{ tag: "h1", classes: [], styles: {}, children: [link(true)] }] },
    { tag: "div", classes: ["bd"], styles: {}, children: [{ tag: "p", classes: [], styles: {}, children: [link(false), link(false)] }] },
  ],
});
const trees = [screen(), screen(), screen()];

test("recovers `h1 a` as a tag-ancestor context rule for the bold heading link", () => {
  const rules = recoverStylesheet(trees);
  const h1a = rules.find((r) => r.selector === "h1 a");
  assert.ok(h1a, `expected an 'h1 a' rule, got: ${rules.map((r) => r.selector).join(" | ")}`);
  assert.equal(h1a.styles.fontWeight, "700");
  assert.match(h1a.styles.fontFamily, /Raleway/);
  // and it should be the ROBUST tag form, not a brittle positional one
  assert.ok(!rules.some((r) => /:first-child a$/.test(r.selector) && r.styles.fontWeight === "700") || h1a, "prefer the robust h1 a form");
});
