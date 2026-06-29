// Grader tests: style-token must be POSITION-AWARE. Today it pools all elements of a
// class-only selector and skips any prop with >1 golden value, so a positional difference
// (last-row border removal) is graded only on degenerate single-row screens. After the
// change it must catch a clone that gets the last-row border WRONG on a MULTI-row screen,
// and pass a clone that reproduces it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { styleTokenDiff } from "../checker/lib/diff.js";

const solid = { borderBottomWidth: "1px", borderBottomStyle: "solid", borderBottomColor: "rgb(227, 230, 234)", color: "rgb(0, 0, 0)" };
const none = { borderBottomWidth: "0px", borderBottomStyle: "none", borderBottomColor: "rgb(27, 34, 48)", color: "rgb(0, 0, 0)" };

const tr = (tdStyles) => ({ tag: "tr", classes: [], styles: {}, children: [{ tag: "td", classes: ["cell"], styles: tdStyles, children: [] }] });
const table = (rowStyles) => ({ tag: "tbody", classes: [], styles: {}, children: rowStyles.map(tr) });

test("multi-row: catches a clone that fails to remove the last row's bottom border", () => {
  // golden: last row drops its border (tbody tr:last-child td { border-bottom: none })
  const golden = table([solid, solid, solid, none]);
  // BAD clone: every row keeps the 1px border, including the last
  const cloneBad = table([solid, solid, solid, solid]);
  const r = styleTokenDiff(golden, cloneBad);
  assert.equal(r.pass, false, "should fail: clone's last-row border differs from golden");
  assert.ok(
    // grader buckets the last-row context as `.cell@...pl` (parent is last child)
    r.mismatches.some((m) => /@.*pl/.test(m.selector) && m.prop.startsWith("borderBottom")),
    `expected a parent-last borderBottom mismatch, got ${JSON.stringify(r.mismatches)}`
  );
});

test("multi-row: passes a clone that correctly removes the last row's border", () => {
  const golden = table([solid, solid, solid, none]);
  const cloneGood = table([solid, solid, solid, none]);
  const r = styleTokenDiff(golden, cloneGood);
  assert.equal(r.pass, true, `expected pass, got mismatches ${JSON.stringify(r.mismatches)}`);
});

test("non-positional props are unaffected (color still graded, no false split failures)", () => {
  const golden = table([solid, solid, solid, none]);
  // clone matches positionally but uses a WRONG text color everywhere → must fail on color
  const wrongColor = (st) => ({ ...st, color: "rgb(255, 0, 0)" });
  const cloneBadColor = table([wrongColor(solid), wrongColor(solid), wrongColor(solid), wrongColor(none)]);
  const r = styleTokenDiff(golden, cloneBadColor);
  assert.equal(r.pass, false);
  assert.ok(r.mismatches.some((m) => m.prop === "color"), "expected a color mismatch");
});
