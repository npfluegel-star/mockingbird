// THE CAPABILITY: predict → probe → VERIFY → emit a scaffold that ENFORCES only probe-confirmed logic
// and DROPS fabrications. Proven end-to-end against the running oracle as the live instance.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createOracle, ORACLE } from "../cloner/lib/oracle-api.js";
import { verifyScaffold } from "../cloner/verify-scaffold.js";

// resources as a recovered rules.json would give them (contract fields + a pk + a path)
const resources = Object.entries(ORACLE).map(([name, r]) => ({
  name, path: r.path, primaryKey: "id", seed: { total: 0 },
  fields: [{ name: "id", type: "number", server: "pk" }, ...r.contract.fields.map((f) => ({ ...f }))],
}));
// the LLM's domain-aware predictions (includes a FALSE bio cap for users — must be dropped)
const llm = {
  orders: [{ type: "ignored-input", target: "total" }, { type: "illegal-transition", target: "status", from: "draft", to: "shipped" }, { type: "rejected-value", target: "quantity" }, { type: "rejected-value", target: "unit_price" }, { type: "delete-guard", whenField: "status", whenValue: "shipped" }],
  users: [{ type: "rejected-value", target: "bio" }],
};

let oracle, base, result, dir;
before(async () => {
  oracle = createOracle();
  await new Promise((r) => oracle.listen(0, r));
  base = `http://localhost:${oracle.address().port}`;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mb-verify-"));
  result = await verifyScaffold({ resources, extraCandidates: llm, liveBase: base, out: dir });
});
after(() => oracle.close());

test("the live oracle verifies most behaviors and DROPS the fabrication", () => {
  assert.ok(result.summary.verified >= 13, `verified ${result.summary.verified} behaviors against the live server`);
  assert.ok(result.summary.dropped >= 1, "at least one predicted fabrication refuted + dropped");
  const md = result.files["VERIFICATION.md"];
  assert.match(md, /REFUTED/, "report has a refuted section");
  assert.match(md, /bio/, "the false bio-cap prediction is in the dropped list");
});

test("VERIFIED behaviors are folded into the scaffold as ENFORCED code", () => {
  const orders = result.files["routes/orders.js"];
  assert.match(orders, /TRANSITIONS = .*"draft"/, "verified forward-only transition folded in");
  assert.match(orders, /UNIQUE = \[.*"email".*\]/, "verified email-uniqueness folded in");
  assert.match(orders, /uniqueErrors/, "uniqueness is enforced by generated code");
});

test("the emitted scaffold BOOTS and enforces a probe-verified rule (email uniqueness)", async () => {
  const { createServer } = await import(pathToFileURL(path.join(dir, "server.js")).href);
  const srv = createServer(); await new Promise((r) => srv.listen(0, r));
  const b = `http://localhost:${srv.address().port}`;
  const post = (p, body) => fetch(b + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    const a = await post("/orders", { email: "dup@example.com", quantity: 1, unit_price: 1 });
    assert.equal(a.status, 201, "first create ok");
    const dup = await post("/orders", { email: "dup@example.com", quantity: 1, unit_price: 1 });
    assert.equal(dup.status, 422, "the VERIFIED uniqueness rule is enforced by the generated backend");
  } finally { srv.close(); }
});
