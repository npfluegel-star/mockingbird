// Recovery tests: positional + grandparent-positional CSS recovery.
// recoverStylesheet must express a value that only applies when an ANCESTOR is positional
// (e.g. `tbody tr:last-child td { border-bottom: none }`) — the gap that blocked a clean
// one-shot. Pure-function tests over synthetic trees; no browser.

import { test } from "node:test";
import assert from "node:assert/strict";
import { recoverStylesheet } from "../cloner/lib/styles.js";

// helper: a styled node
const n = (tag, classes, styles, children = []) => ({ tag, classes, styles, children });

// base td style (a normal row): solid 1px bottom border
const tdSolid = { color: "rgb(0, 0, 0)", borderBottomWidth: "1px", borderBottomStyle: "solid", borderBottomColor: "rgb(227, 230, 234)" };
// last-row td style: border removed
const tdNone = { color: "rgb(0, 0, 0)", borderBottomWidth: "0px", borderBottomStyle: "none", borderBottomColor: "rgb(27, 34, 48)" };

function tableTree(rowStyles) {
  // tbody > tr* > td.cell  (one td per row for simplicity)
  const rows = rowStyles.map((st) => n("tr", [], {}, [n("td", ["cell"], st)]));
  return n("tbody", [], {}, rows);
}

test("recovers grandparent-positional rule: tr:last-child td.cell drops its bottom border", () => {
  // 4 rows: first three solid, last one border:none (the fixture's tbody tr:last-child td)
  const multi = tableTree([tdSolid, tdSolid, tdSolid, tdNone]);
  // a single-row filtered screen: its only row is also the last → border:none
  const single = tableTree([tdNone]);

  const sheet = recoverStylesheet([multi, single]);
  const bySel = new Map(sheet.map((r) => [r.selector, r]));

  // base rule keeps the MODAL (solid) border — the majority of tds have it
  const base = bySel.get("td.cell");
  assert.ok(base, "expected a base td.cell rule");
  assert.equal(base.styles.borderBottomWidth, "1px");
  assert.equal(base.styles.borderBottomStyle, "solid");

  // the positional rule expresses the last-row removal as tr:last-child td.cell
  const pos = bySel.get("tr:last-child td.cell");
  assert.ok(pos, "expected a tr:last-child td.cell positional rule");
  assert.equal(pos.styles.borderBottomWidth, "0px");
  assert.equal(pos.styles.borderBottomStyle, "none");
  // and only the DIFFERING props are emitted (not the whole blob)
  assert.equal(pos.styles.color, undefined, "positional rule should carry only diffs");
});

test("self :last-child variant is still recovered for last-sibling differences", () => {
  // a row whose LAST cell differs from the others (self-positional, not ancestor)
  const cellA = { color: "rgb(0, 0, 0)", textAlign: "left" };
  const cellLast = { color: "rgb(0, 0, 0)", textAlign: "right" };
  const tree = n("tr", [], {}, [n("td", ["c"], cellA), n("td", ["c"], cellA), n("td", ["c"], cellA), n("td", ["c"], cellLast)]);
  const sheet = recoverStylesheet([tree]);
  const bySel = new Map(sheet.map((r) => [r.selector, r]));
  assert.equal(bySel.get("td.c").styles.textAlign, "left");
  const last = bySel.get("td.c:last-child");
  assert.ok(last, "expected a self :last-child rule");
  assert.equal(last.styles.textAlign, "right");
});

test("no positional rule emitted when nothing differs by position", () => {
  const uniform = { color: "rgb(0, 0, 0)", borderBottomWidth: "1px", borderBottomStyle: "solid" };
  const tree = tableTree([uniform, uniform, uniform]);
  const sheet = recoverStylesheet([tree]);
  const positional = sheet.filter((r) => /:(last|first)-child/.test(r.selector));
  assert.equal(positional.length, 0, "uniform table should yield no positional rules");
});
