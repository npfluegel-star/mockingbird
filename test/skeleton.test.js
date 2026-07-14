// treeToSkeleton must convey PERIODIC sibling repetition (a repeating GROUP of N elements,
// e.g. HN's [story-row, subtext-row, spacer-row] × 30), not only consecutive identical runs.
// Otherwise a deeply-nested/alternating table collapses to a tiny count and the clone
// under-builds it (HN front page: 30 stories → 4 rows, structural 0.11).

import { test } from "node:test";
import assert from "node:assert/strict";
import { treeToSkeleton } from "../cloner/lib/skeleton.js";

// pruneTree-shaped node: { tag, selector, children }
const node = (tag, cls, children = []) => ({ tag, selector: cls ? "." + cls : tag, children });

test("collapses a period-3 group repeated many times into one group + a count", () => {
  const kids = [];
  for (let i = 0; i < 30; i++) {
    kids.push(node("tr", "athing"), node("tr", null), node("tr", "spacer"));
  }
  const tbody = node("tbody", null, kids);
  const out = treeToSkeleton(tbody);
  // the count must be conveyed (×30), not under-reported as ×3/×4
  assert.match(out, /×30/, `expected a ×30 group marker, got:\n${out}`);
  // and the skeleton must NOT inline all 90 rows (it shows the group ONCE)
  const trCount = (out.match(/<tr/g) || []).length;
  assert.ok(trCount <= 6, `group should be shown once (≈3 <tr>), got ${trCount}`);
  // all three row variants of the group are represented
  assert.match(out, /class="athing"/);
  assert.match(out, /class="spacer"/);
});

test("preserves the existing consecutive-run collapse (period 1)", () => {
  const ul = node("ul", null, [node("li", null), node("li", null), node("li", null), node("li", null)]);
  const out = treeToSkeleton(ul);
  assert.match(out, /×4/, `expected ×4 for a 4-li run, got:\n${out}`);
});

test("collapses items that differ only by a content-encoding modifier class", () => {
  // each country has <i class="flag-icon flag-icon-XX"> — structurally identical, but the
  // per-item modifier class would block a naive deep-sig collapse. The skeleton must
  // normalize state/content modifiers (like the structural grader) and collapse to ×N.
  const item = (code) => ({ tag: "div", selector: ".country", children: [{ tag: "i", selector: ".flag-icon.flag-icon-" + code, children: [] }] });
  const list = { tag: "div", selector: "div", children: ["us", "ca", "mx", "uk", "de", "fr"].map(item) };
  const out = treeToSkeleton(list);
  assert.match(out, /×6/, `expected ×6 despite per-item flag-icon-XX classes, got:\n${out}`);
});

test("budgets a long run of same-shallow-sig siblings whose DEEP structure varies", () => {
  // a heterogeneous table: 20 rows all `tr.reserved`, each holding a structurally UNIQUE cell
  // (distinct span class per row) — exact collapse can't compress them and every row is its own
  // shape. Clustering must cap at MAX_SHAPE_CLUSTERS distinct reps + a "+N more" tail count, not
  // inline all 20 (and not silently drop them).
  const row = (k) => ({ tag: "tr", selector: ".reserved", children: [{ tag: "td", selector: ".cell", children: [{ tag: "span", selector: ".v" + k, children: [] }] }] });
  const kids = [];
  for (let k = 0; k < 20; k++) kids.push(row(k));
  const out = treeToSkeleton({ tag: "tbody", selector: "tbody", children: kids });
  assert.match(out, /\+\d+ more/, `expected a "+N more" budget marker, got:\n${out.slice(0, 400)}`);
  const trCount = (out.match(/<tr/g) || []).length;
  assert.ok(trCount <= 9, `should cap at ~MAX_SHAPE_CLUSTERS(8) representative rows, got ${trCount}`);
});

test("shallow-run clustering surfaces EVERY distinct deep-shape (Wikipedia reference-list cite variety)", () => {
  // 28 `<li>` (class-less → shallow sig `li|`) whose child <cite> cycles 4 class-signatures
  // (journal/web/book/news) in an irregular order so exact-period collapse can't fire. The OLD
  // "first-3 reps" collapse dropped whichever classes weren't in the first 3 → the dog struct
  // long-tail (cite.cs1.journal have 0). Clustering must surface a representative of ALL FOUR.
  const li = (kind) => ({
    tag: "li", selector: "li", children: [
      { tag: "cite", selector: ".citation.cs1." + kind, children: [{ tag: "span", selector: ".author", children: [] }] },
    ],
  });
  const order = "journal web book news journal book web journal news web journal book news journal web book journal web news journal book web journal news book web journal news".split(" ");
  const kids = order.map(li);
  const out = treeToSkeleton({ tag: "ol", selector: ".references", children: kids });
  for (const kind of ["journal", "web", "book", "news"]) {
    assert.match(out, new RegExp("citation cs1 " + kind), `every distinct cite class must be surfaced; missing ${kind} in:\n${out.slice(0, 500)}`);
  }
  // still bounded: not all 28 li inlined, and a count marker is present
  const liCount = (out.match(/<li/g) || []).length;
  assert.ok(liCount < 28, `run must collapse, got ${liCount} <li>`);
  assert.match(out, /more/, "expected per-shape / tail count markers");
});

test("budgets a long run of LEAF siblings with varying classes (code tokens)", () => {
  // syntax-highlighted code: hundreds of `<span class="token TYPE">` leaves with DIFFERENT
  // type classes (keyword/string/punctuation) — they neither collapse nor hit the same-sig
  // budget. A long run of leaves must still be bounded to a few reps + a count.
  // APERIODIC token classes (no repeating group) so the exact collapse can't catch them —
  // this is the case the leaf-budget exists for (real highlighted code mixes types irregularly).
  const tok = (cls) => ({ tag: "span", selector: ".token." + cls, children: [] });
  const seq = "keyword string punct op fn comment keyword keyword string fn op keyword string punct comment fn op string keyword fn comment op punct keyword string fn keyword op string comment fn punct keyword op fn string keyword comment op".split(" ");
  const kids = seq.map(tok);
  const out = treeToSkeleton({ tag: "code", selector: ".language-js", children: kids });
  assert.match(out, /\+\d+ more/, `expected a "+N more" budget marker for the token run, got:\n${out.slice(0, 300)}`);
  const spanCount = (out.match(/<span/g) || []).length;
  assert.ok(spanCount <= 5, `should show ≤3-ish representative tokens, got ${spanCount}`);
});

test("does not collapse a short non-repeating list", () => {
  const div = node("div", null, [node("h1", null), node("p", null)]);
  const out = treeToSkeleton(div);
  assert.ok(!/repeat/.test(out), "a 2-element non-repeat list must not be collapsed");
});
