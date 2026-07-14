// LEG 4 — the behavior frontier: eject must emit the RECOVERED BEHAVIOR (state machine, cascade
// side-effects, computed fields, aggregate rollups, FK integrity) as real editable code, and infer a
// best-guess functional scaffold (LOGIC.md). Behaviors that only owned-instance probing can recover.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ejectProject } from "../cloner/lib/codegen.js";
import { inferLogicHeuristic, genLogicMd } from "../cloner/lib/infer-logic.js";

// a recovered contract WITH behavior (as owned-instance probing would produce)
const RULES = { resources: [
  { name: "orders", path: "/api/orders", primaryKey: "id", seed: { total: 0 }, sideEffects: [{ on: "delete", child: "items", via: "order_id" }], fields: [
    { name: "id", type: "number", server: "pk" },
    { name: "title", type: "string", required: true },
    { name: "slug", type: "string", computed: { transform: "slugify", from: "title" } },
    { name: "status", type: "string", transitions: { draft: ["submitted"], submitted: ["shipped"] } },
    { name: "item_count", type: "number", server: "aggregate", aggregate: { fn: "count", child: "items", via: "order_id", col: "*" } },
  ] },
  { name: "items", path: "/api/items", primaryKey: "id", seed: { total: 0 }, fields: [
    { name: "id", type: "number", server: "pk" },
    { name: "order_id", type: "number", foreignKey: { resource: "orders", field: "id" } },
    { name: "label", type: "string" },
  ] },
] };

function ejectToTmp(rules) {
  const files = ejectProject(rules, { target: "shop" });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mb-beh-"));
  for (const [rel, c] of Object.entries(files)) { const d = path.join(dir, rel); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.writeFileSync(d, c); }
  return { dir, files };
}
const J = { "content-type": "application/json" };

test("ejected code EMITS the recovered behavior as source", () => {
  const { files } = ejectToTmp(RULES);
  assert.match(files["routes/orders.js"], /TRANSITIONS = .*"draft":\["submitted"\]/, "state machine emitted");
  assert.match(files["routes/orders.js"], /illegal transition/, "transition guard emitted");
  assert.match(files["routes/orders.js"], /SIDE_EFFECTS =.*items/, "cascade emitted");
  assert.match(files["routes/orders.js"], /AGGREGATES =.*item_count/, "aggregate rollup emitted");
  assert.match(files["routes/orders.js"], /derive\(/, "computed derivation emitted");
  assert.match(files["routes/items.js"], /fkErrors/, "FK integrity emitted");
  assert.ok(files["transforms.js"] && files["LOGIC.md"], "transforms + LOGIC.md generated");
});

test("the ejected project ENFORCES the recovered behavior at runtime", async () => {
  const { dir } = ejectToTmp(RULES);
  const { createServer } = await import(pathToFileURL(path.join(dir, "server.js")).href);
  const srv = createServer(); await new Promise((r) => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  const post = (p, b) => fetch(base + p, { method: "POST", headers: J, body: JSON.stringify(b) });
  const put = (p, b) => fetch(base + p, { method: "PUT", headers: J, body: JSON.stringify(b) });
  try {
    const order = await (await post("/api/orders", { title: "My First Order", status: "draft" })).json();
    assert.equal(order.slug, "my-first-order", "COMPUTED: slug derived from title");
    assert.equal(order.item_count, 0, "AGGREGATE: rollup starts at 0");

    const badFk = await post("/api/items", { order_id: 9999, label: "x" });
    assert.equal(badFk.status, 422, "FK: unknown parent rejected");
    await post("/api/items", { order_id: order.id, label: "a" });
    const withChild = await (await fetch(base + "/api/orders/" + order.id)).json();
    assert.equal(withChild.item_count, 1, "AGGREGATE: rollup reflects the child");

    const illegal = await put("/api/orders/" + order.id, { status: "shipped" });
    assert.equal(illegal.status, 422, "STATE MACHINE: draft→shipped rejected");
    const legal = await put("/api/orders/" + order.id, { status: "submitted" });
    assert.equal(legal.status, 200, "STATE MACHINE: draft→submitted allowed");

    await fetch(base + "/api/items", {}); // ensure child exists
    await fetch(base + "/api/orders/" + order.id, { method: "DELETE" });
    const items = await (await fetch(base + "/api/items")).json();
    assert.equal(items.filter((i) => i.order_id === order.id).length, 0, "SIDE-EFFECT: cascade deleted the children");
  } finally { srv.close(); }
});

test("all-optional resource (GraphQL-input-type shape): POST {} → 201 via DEFAULT VALUES, not a SQL error", async () => {
  // GraphQL input types often have NO required fields — an empty POST must still insert cleanly
  const rules = { resources: [{ name: "filters", path: "/api/filters", primaryKey: "id", seed: { total: 0 }, fields: [
    { name: "id", type: "number", server: "pk" }, { name: "eq", type: "string" }, { name: "gte", type: "number" },
  ] }] };
  const { dir } = ejectToTmp(rules);
  const { createServer } = await import(pathToFileURL(path.join(dir, "server.js")).href);
  const srv = createServer(); await new Promise((r) => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  try {
    const r = await fetch(base + "/api/filters", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(r.status, 201, "empty POST inserts a default row (no '() VALUES ()' syntax error)");
    assert.equal((await (await fetch(base + "/api/filters")).json()).length, 1, "row persisted");
  } finally { srv.close(); }
});

test("logic inference proposes a best-guess functional scaffold", () => {
  const inf = inferLogicHeuristic(RULES);
  const orders = inf.find((r) => r.resource === "orders");
  assert.ok(orders.hypotheses.some((h) => h.kind === "state-machine"), "infers the workflow");
  assert.ok(orders.hypotheses.some((h) => h.kind === "cascade"), "infers composition/ownership");
  const md = genLogicMd(inf, "shop");
  assert.match(md, /best-guess functional scaffold/);
  assert.match(md, /state-machine/, "LOGIC.md documents the inferred workflow");
});
