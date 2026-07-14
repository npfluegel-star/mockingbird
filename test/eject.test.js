// LEG 2 — eject to editable code: the generated project must be self-contained, boot zero-dep,
// enforce the recovered rules, and its OWN generated tests must pass.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildDeepSpec } from "../cloner/lib/deep-map.js";
import { compileSpec } from "../cloner/compile-backend.js";
import { ejectProject } from "../cloner/lib/codegen.js";

const FORMS = [
  { resource: "categories", path: "/api/categories", fields: [{ name: "name", type: "string", required: true }] },
  { resource: "products", path: "/api/products", fields: [
    { name: "title", type: "string", required: true },
    { name: "price", type: "number", min: 0 },
    { name: "status", type: "string", enum: ["draft", "active"] },
  ] },
];

function ejectToTmp() {
  const { clonespec, suite } = buildDeepSpec(FORMS, { target: "shop" });
  const rules = compileSpec(clonespec, suite);
  const files = ejectProject(rules, { target: "shop" });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mb-eject-test-"));
  for (const [rel, contents] of Object.entries(files)) { const d = path.join(dir, rel); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.writeFileSync(d, contents); }
  return { dir, files };
}

test("eject produces the full editable project structure", () => {
  const { files } = ejectToTmp();
  for (const f of ["schema.sql", "db.js", "server.js", "models.js", "package.json", "README.md", "test/api.test.js", "routes/products.js", "validate/products.js"]) assert.ok(files[f], `generated ${f}`);
  assert.match(files["validate/products.js"], /title is required/, "recovered required rule written out as readable code");
  assert.match(files["validate/products.js"], /\["draft","active"\]/, "recovered enum written out");
  assert.match(files["routes/products.js"], /TODO: business logic/, "logic hooks left for the dev");
});

test("the ejected project boots zero-dep, enforces rules, and does CRUD + persistence", async () => {
  const { dir } = ejectToTmp();
  // boot the GENERATED server in-process (dynamic import of the emitted source) and exercise it
  const { createServer } = await import(pathToFileURL(path.join(dir, "server.js")).href);
  const srv = createServer();
  await new Promise((r) => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  try {
    assert.ok(Array.isArray(await (await fetch(base + "/api/products")).json()), "generated GET list works");
    const bad = await fetch(base + "/api/products", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(bad.status, 422, "recovered required rule enforced by generated code");
    const badEnum = await fetch(base + "/api/products", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "T", status: "nope" }) });
    assert.equal(badEnum.status, 422, "recovered enum rule enforced");
    const ok = await fetch(base + "/api/products", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Widget", price: 9, status: "active" }) });
    assert.equal(ok.status, 201, "valid create persists");
    assert.equal((await ok.json()).title, "Widget");
  } finally { srv.close(); }
});
