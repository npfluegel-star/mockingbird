// Per-page decomposition: split a multi-page CloneSpec into a shared SHELL (built once) + one
// page per route (its unique body + the API calls it fires). This is what feeds per-page build
// agents — the shell agent builds the chrome, each page agent builds one route's body, and the
// stitch step reassembles them into one server. Built on layout.extractSharedShell / pageBody.

import { test } from "node:test";
import assert from "node:assert/strict";
import { decompose } from "../cloner/decompose.js";

const header = { tag: "header", selector: ".site-header", children: [] };
const footer = { tag: "footer", selector: ".site-footer", children: [] };
const tree = (mainSel) => ({ tag: "body", selector: ".app", children: [header, { tag: "main", selector: mainSel, children: [] }, footer] });

const spec = {
  screens: [
    { id: "s-home", route: "/", apiCalls: ["GET /api/feed -> 200"] },
    { id: "s-list", route: "/list", apiCalls: ["GET /api/items -> 200"] },
    { id: "s-list2", route: "/list", apiCalls: ["GET /api/items?page=2 -> 200"] }, // same route, 2nd probe-state
    { id: "s-detail", route: "/item/:id", apiCalls: ["GET /api/items/:id -> 200"] },
  ],
};
const treesById = { "s-home": tree(".home"), "s-list": tree(".listing"), "s-list2": tree(".listing"), "s-detail": tree(".detail") };

test("extracts the shared shell once and one page per distinct route", () => {
  const d = decompose(spec, treesById);
  assert.deepEqual(d.shell.regions.map((r) => r.role).sort(), ["footer", "header"]);
  // 4 screens but 3 distinct routes → 3 pages
  assert.equal(d.pages.length, 3);
  assert.deepEqual(d.pages.map((p) => p.route).sort(), ["/", "/item/:id", "/list"]);
});

test("each page carries only its unique body + the union of its route's API calls", () => {
  const d = decompose(spec, treesById);
  const list = d.pages.find((p) => p.route === "/list");
  assert.equal(list.bodyRegions, 1); // just the unique <main>, not the shared chrome
  assert.equal(list.apiCalls.length, 2); // both list probe-states' calls unioned
});
