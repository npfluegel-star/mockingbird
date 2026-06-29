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

test("no positional rule when the position bucket is MIXED (position doesn't predict it)", () => {
  // an h1 under a first-child container is WHITE on one screen (a hero) but GRAY on another
  // (an auth page) — the position `container:first-child h1` does NOT predict the value, so
  // emitting a white rule would wrongly whiten the auth heading. Must emit nothing positional.
  const white = { color: "rgb(255, 255, 255)" };
  const gray = { color: "rgb(55, 58, 60)" };
  const heroScreen = n("div", ["page"], {}, [n("div", ["container"], {}, [n("h1", [], white)])]);
  const authScreen = n("div", ["page"], {}, [
    n("div", ["container"], {}, [n("h1", [], gray)]),
    n("div", ["x"], {}, [n("h1", [], gray)]), // extra gray h1s so the BASE modal is gray
    n("div", ["y"], {}, [n("h1", [], gray)]),
  ]);
  const sheet = recoverStylesheet([heroScreen, authScreen]);
  const sels = sheet.map((r) => r.selector);
  assert.equal(sheet.find((r) => r.selector === "h1").styles.color, "rgb(55, 58, 60)", "base h1 should be gray");
  assert.ok(
    !sels.some((s) => /container:first-child h1/.test(s)),
    `position is mixed → must not emit a container:first-child h1 rule, got ${sels.filter((s) => s.includes("h1")).join(", ")}`
  );
});

test("no positional rule emitted when nothing differs by position", () => {
  const uniform = { color: "rgb(0, 0, 0)", borderBottomWidth: "1px", borderBottomStyle: "solid" };
  const tree = tableTree([uniform, uniform, uniform]);
  const sheet = recoverStylesheet([tree]);
  const positional = sheet.filter((r) => /:(last|first)-child/.test(r.selector));
  assert.equal(positional.length, 0, "uniform table should yield no positional rules");
});
