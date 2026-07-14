// Recovery tests: JOINT-posSuffix positional CSS recovery (aligned to the style-token grader's
// cells). recoverStylesheet must express a box-spacing value that applies only in a specific
// position cell, via an EXACT joint-cell selector (present flags positive, absent flags negated,
// parent via the child combinator) so it lands on exactly the grader cell and never leaks onto
// adjacent cells. Positional recovery is scoped to BOX-SPACING props (padding/margin/gap): those
// are reliably position-predicted and the clone reproduces layout structure faithfully, whereas
// content/typography props leak on regenerated content structure (measured net-regression), so
// they're left to base + ancestor-context. Pure-function tests over synthetic trees; no browser.

import { test } from "node:test";
import assert from "node:assert/strict";
import { recoverStylesheet } from "../cloner/lib/styles.js";
import { posSelector } from "../cloner/lib/positions.js";

// helper: a styled node
const n = (tag, classes, styles, children = []) => ({ tag, classes, styles, children });

test("recovers a box-spacing positional override via an EXACT joint-cell selector (last child extra margin)", () => {
  // a list whose LAST item has extra top margin; 3 screens give the `li@sl` cell support ≥3.
  const mid = { color: "rgb(0, 0, 0)", marginTop: "0px" };
  const last = { color: "rgb(0, 0, 0)", marginTop: "20px" };
  const listScreen = () => n("ul", [], {}, [n("li", ["item"], mid), n("li", ["item"], mid), n("li", ["item"], last)]);
  const sheet = recoverStylesheet([listScreen(), listScreen(), listScreen()]);
  const bySel = new Map(sheet.map((r) => [r.selector, r]));

  // base keeps the modal (0px) margin
  assert.equal(bySel.get("li.item").styles.marginTop, "0px");

  // the last-item margin is a positional override on the @sl cell — exact-cell selector: self is
  // last-but-not-first, parent is a middle child (negated), via the child combinator.
  const pos = sheet.find((r) => r.base === "li.item" && r.pseudo === "@sl");
  assert.ok(pos, `expected an @sl positional rule, got: ${sheet.filter((r) => r.base === "li.item").map((r) => r.pseudo).join(", ")}`);
  assert.equal(pos.selector, posSelector("li.item", "@sl"));
  assert.match(pos.selector, /:not\(:first-child\):last-child/, "self must pin all flags exactly");
  assert.match(pos.selector, /:not\(:first-child\):not\(:last-child\) > /, "parent (middle) pinned via child combinator");
  assert.equal(pos.styles.marginTop, "20px");
  assert.equal(pos.styles.color, undefined, "only the differing box-spacing prop is emitted");
});

test("content/typography props are NOT positionally overridden (they leak on regenerated structure)", () => {
  // last cell differs in textAlign AND color — both content props. Even with ample support these
  // must NOT produce positional rules (deliberately scoped out; base/ancestor handle them).
  const midC = { textAlign: "left", color: "rgb(0, 0, 0)", paddingLeft: "0px" };
  const lastC = { textAlign: "right", color: "rgb(9, 9, 9)", paddingLeft: "8px" };
  const rowScreen = () => n("tr", [], {}, [n("td", ["c"], midC), n("td", ["c"], midC), n("td", ["c"], lastC)]);
  const sheet = recoverStylesheet([rowScreen(), rowScreen(), rowScreen()]);
  const positional = sheet.filter((r) => r.pseudo);
  assert.ok(positional.every((r) => r.styles.textAlign === undefined && r.styles.color === undefined),
    `content props must not appear in positional rules, got: ${JSON.stringify(positional.map((r) => r.styles))}`);
  // but a box-spacing positional delta on the same last cell IS recovered
  assert.ok(positional.some((r) => r.base === "td.c" && r.styles.paddingLeft === "8px"), "box-spacing positional delta should still be recovered");
});

test("CSS-escapes special chars in class names (Tailwind bg-white/85, hover:opacity-80)", () => {
  // Tailwind/modern utility classes contain /, :, [, ] — unescaped, the compiled CSS selector
  // is INVALID and never applies in the clone (it renders default styles). The emitted
  // selector must escape them so the rule is valid CSS.
  const tree = n("div", ["bg-white/85", "hover:opacity-80", "[&_.ea-body]:flex"], { backgroundColor: "rgb(1, 2, 3)" });
  const sheet = recoverStylesheet([tree]);
  const sel = sheet[0].selector;
  assert.match(sel, /bg-white\\\//, `'/' must be escaped, got: ${sel}`);
  assert.match(sel, /hover\\:/, `':' must be escaped, got: ${sel}`);
  assert.match(sel, /\\\[/, `'[' must be escaped, got: ${sel}`);
  // a normal class is untouched
  assert.ok(recoverStylesheet([n("div", ["card"], { color: "rgb(0,0,0)" })])[0].selector === "div.card");
});

test("no positional rule when a joint cell is MIXED across screens (single-valued gate)", () => {
  // identical structure, but the only-child .box has paddingTop 30px on some screens and 0px on
  // others → the SAME joint cell holds two values → recovery must skip it (the grader also only
  // asserts single-valued golden cells, so emitting either value would just create mismatches).
  const screen = (pt) => n("div", ["wrap"], {}, [n("div", ["box"], { paddingTop: pt })]);
  const sheet = recoverStylesheet([screen("30px"), screen("0px"), screen("30px"), screen("0px")]);
  const posBox = sheet.filter((r) => r.base === "div.box" && r.pseudo);
  assert.equal(posBox.length, 0, "a mixed joint cell must yield no positional rule");
});

test("no positional rule emitted when nothing differs by position", () => {
  const uni = { color: "rgb(0, 0, 0)", paddingTop: "5px" };
  const tree = n("ul", [], {}, [n("li", ["i"], uni), n("li", ["i"], uni), n("li", ["i"], uni), n("li", ["i"], uni)]);
  const sheet = recoverStylesheet([tree]);
  const positional = sheet.filter((r) => r.pseudo);
  assert.equal(positional.length, 0, "uniform list should yield no positional rules");
});
