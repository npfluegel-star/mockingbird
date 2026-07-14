// LEG 1 — the mock/sandbox server: scenario overrides, latency + error injection, stateless mode,
// and the /__mock control plane — all layered on the enforcing interpreter (rules still hold).

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import { buildDeepSpec } from "../cloner/lib/deep-map.js";
import { compileSpec } from "../cloner/compile-backend.js";
import { buildSchemaSql } from "../cloner/lib/schema.js";
import { createMockApp } from "../cloner/lib/mock-server.js";

function compile(forms) {
  const { clonespec, suite } = buildDeepSpec(forms, { target: "shop" });
  const rules = compileSpec(clonespec, suite);
  rules.__schemaSql = buildSchemaSql(rules);
  const db = new DatabaseSync(":memory:");
  db.exec(rules.__schemaSql);
  return { db, rules };
}
const FORMS = [{ resource: "widgets", path: "/api/widgets", fields: [
  { name: "name", type: "string", required: true },
  { name: "status", type: "string", enum: ["draft", "active"] },
] }];

let server, base, mockCfg;
before(async () => {
  const { db, rules } = compile(FORMS);
  mockCfg = { latency: 0, errorRate: 0, stateless: false, scenarios: {} };
  const handler = createMockApp(db, rules, mockCfg);
  server = http.createServer(handler);
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

const get = (p, h) => fetch(base + p, { headers: h });
const post = (p, body, h) => fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...(h || {}) }, body: JSON.stringify(body) });

test("baseline: the mock enforces recovered rules (required, enum) and reads real-shaped data", async () => {
  const bad = await post("/api/widgets", { status: "active" }); // missing required name
  assert.equal(bad.status, 422, "required rule still enforced");
  const ok = await post("/api/widgets", { name: "A", status: "active" });
  assert.equal(ok.status, 201);
  const list = await (await get("/api/widgets")).json();
  assert.ok(Array.isArray(list) ? list.length >= 1 : true, "seeded/created rows read back");
});

test("scenario: X-Mock-Scenario forces an EMPTY list without touching data", async () => {
  const empty = await (await get("/api/widgets", { "X-Mock-Scenario": "widgets=empty" })).json();
  const rows = Array.isArray(empty) ? empty : Object.values(empty).find(Array.isArray) || [];
  assert.equal(rows.length, 0, "forced empty");
  const normal = await (await get("/api/widgets")).json(); // data untouched
  const rows2 = Array.isArray(normal) ? normal : Object.values(normal).find(Array.isArray) || [];
  assert.ok(rows2.length >= 1, "data still present after the empty scenario");
});

test("scenario: error:<code> forces that status on any route/method", async () => {
  const r = await get("/api/widgets", { "X-Mock-Scenario": "widgets=error:503" });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).mock, true);
});

test("latency injection adds the configured delay", async () => {
  mockCfg.latency = 60;
  const t0 = Date.now();
  await get("/api/widgets");
  mockCfg.latency = 0;
  assert.ok(Date.now() - t0 >= 55, "response delayed by ~latency");
});

test("error-rate injection returns 5xx", async () => {
  const r = await get("/api/widgets", { "X-Mock-Error": "1" }); // per-request 100% error
  assert.equal(r.status, 503);
});

test("stateless mode: writes still VALIDATE (422) but don't persist", async () => {
  mockCfg.stateless = true;
  const before = (await (await get("/api/widgets")).json());
  const beforeN = (Array.isArray(before) ? before : Object.values(before).find(Array.isArray) || []).length;
  const bad = await post("/api/widgets", {}); // missing name
  assert.equal(bad.status, 422, "still enforces in stateless mode");
  const ok = await post("/api/widgets", { name: "Ghost", status: "draft" });
  assert.equal(ok.status, 201);
  assert.equal((await ok.json()).mock, true, "synthesized, not persisted");
  const after = (await (await get("/api/widgets")).json());
  const afterN = (Array.isArray(after) ? after : Object.values(after).find(Array.isArray) || []).length;
  assert.equal(afterN, beforeN, "row count unchanged — nothing persisted");
  mockCfg.stateless = false;
});

test("control plane: /__mock/spec self-describes, /__mock/reset reseeds", async () => {
  const spec = await (await get("/__mock/spec")).json();
  assert.ok(spec.resources.some((r) => r.name === "widgets"), "spec lists the routes");
  const reset = await (await post("/__mock/reset", {})).json();
  assert.equal(reset.reset, true);
});
