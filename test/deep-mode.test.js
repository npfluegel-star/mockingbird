// DEEP MODE (D0): recover business RULES from client-side HTML form constraints (no server write),
// map them into the existing `discovered` vocabulary, and compile a backend that ENFORCES them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { normalizeForms } from "../cloner/lib/constraints.js";
import { buildDeepSpec, fuseForms, fuseReferenceRules } from "../cloner/lib/deep-map.js";
import { compileSpec } from "../cloner/compile-backend.js";
import { buildSchemaSql } from "../cloner/lib/schema.js";
import { createApp } from "../cloner/lib/backend-runtime.js";

// the client rules of fixture-deep, as the constraint harvester would return them
const FORMS = [{ resource: "contacts", path: "/api/contacts", fields: [
  { name: "name", type: "string", required: true, minLength: 2, maxLength: 50 },
  { name: "email", type: "email", required: true },
  { name: "age", type: "number", min: 18, max: 120 },
  { name: "status", type: "string", enum: ["Active", "Lead", "Archived"] },
  { name: "website", type: "url" },
  { name: "zip", type: "string", pattern: "^[0-9]{5}$" },
] }];

function call(handler, method, path, body) {
  return new Promise((resolve) => {
    const req = new EventEmitter();
    req.method = method; req.url = path; req.headers = {};
    const res = { writeHead(c) { this._c = c; }, end(p) { resolve({ status: this._c, json: p ? JSON.parse(p) : null }); } };
    handler(req, res);
    process.nextTick(() => { if (body !== undefined) req.emit("data", Buffer.from(JSON.stringify(body))); req.emit("end"); });
  });
}

test("normalizeForms maps a raw HTML-constraint harvest into the deep-map form shape", () => {
  const raw = [{ action: "https://site.test/api/contacts", fields: [
    { name: "email", type: "email", required: true, pattern: undefined, minLength: undefined, maxLength: undefined, min: undefined, max: undefined, enum: undefined },
    { name: "status", type: "string", required: false, enum: ["Active", "Lead"] },
  ] }];
  const forms = normalizeForms(raw, "https://site.test");
  assert.equal(forms[0].path, "/api/contacts");
  assert.equal(forms[0].resource, "contacts");
  assert.deepEqual(forms[0].fields[0], { name: "email", type: "email", required: true }); // undefined keys stripped
  assert.deepEqual(forms[0].fields[1].enum, ["Active", "Lead"]);
});

test("deep-map recovers the client rules into `discovered` (RECALL = ground truth)", () => {
  const { suite } = buildDeepSpec(FORMS, { target: "fixture-deep" });
  const d = suite.discovered.byResource["/api/contacts"];
  assert.deepEqual(d.required.sort(), ["email", "name"], "required recovered");
  assert.deepEqual(d.enums.status, ["Active", "Lead", "Archived"], "enum domain recovered from <select>");
  assert.equal(d.formats.email, "email", "email format recovered from type=email");
  assert.equal(d.formats.website, "url", "url format recovered");
  assert.equal(d.patterns.zip, "^[0-9]{5}$", "regex pattern recovered");
  assert.deepEqual(d.lengths.name, { minLength: 2, maxLength: 50 }, "length constraints recovered");
  assert.deepEqual(d.ranges.age, { min: 18, max: 120 }, "numeric range recovered");
});

test("fuseForms unions rules across sources (required OR, first-present rules, provenance)", () => {
  const html = { name: "html-constraints", forms: [{ resource: "contacts", path: "/api/contacts", fields: [
    { name: "name", type: "string", required: true }, // HTML says required
    { name: "email", type: "email", required: true },
  ] }] };
  const js = { name: "js-bundle", forms: [{ resource: "contacts", path: "/api/contacts", fields: [
    { name: "name", type: "string", minLength: 2 }, // JS adds a length rule
    { name: "status", type: "string", enum: ["Active", "Lead"] }, // JS-only field
  ] }] };
  const { forms, provenance } = fuseForms([js, html]); // js first (more authoritative), html second
  const by = Object.fromEntries(forms[0].fields.map((f) => [f.name, f]));
  assert.equal(by.name.required, true, "required if ANY source says so");
  assert.equal(by.name.minLength, 2, "length rule carried from the JS source");
  assert.equal(by.email.type, "email", "html-only field kept (format derived later in buildDeepSpec)");
  assert.deepEqual(by.status.enum, ["Active", "Lead"], "js-only field kept");
  assert.deepEqual(provenance["/api/contacts"].name.sort(), ["html-constraints", "js-bundle"], "provenance records both sources");
});

test("FK relationships resolve to a sibling resource by singular root (categoryId → categories)", () => {
  const forms = [
    { resource: "categories", path: "/api/categories", fields: [{ name: "name", type: "string", required: true }] },
    { resource: "products", path: "/api/products", fields: [{ name: "title", type: "string", required: true }, { name: "categoryId", type: "number" }] },
  ];
  const { clonespec, suite } = buildDeepSpec(forms, { target: "store" });
  const rules = compileSpec(clonespec, suite);
  const products = rules.resources.find((r) => r.name === "products");
  const fk = products.fields.find((f) => f.name === "categoryId");
  assert.ok(fk.foreignKey, "categoryId recovered as a foreign key");
  assert.equal(fk.foreignKey.resource, "categories", "resolves to the real categories resource (not a synthesized referent)");
  assert.ok(!rules.referents.some((r) => r.name === "category"), "no bogus 'category' referent synthesized");
});

test("readOnly (server-managed) fields are seeded + returned but excluded from write input", () => {
  const forms = [{ resource: "widgets", path: "/api/widgets", fields: [
    { name: "name", type: "string", required: true },
    { name: "nodeId", type: "string", serverManaged: true }, // OpenAPI readOnly:true
  ] }];
  const { clonespec, suite } = buildDeepSpec(forms, { target: "w" });
  const rules = compileSpec(clonespec, suite);
  const nodeId = rules.resources[0].fields.find((f) => f.name === "nodeId");
  assert.equal(nodeId.server, "other", "readOnly field is server-managed, not a validated input");
});

test("fuseReferenceRules overlays deep-mode write rules onto an observed read suite", () => {
  const refSuite = { steps: [{ name: "/api/contacts:list", response: { status: 200, body: { contacts: [{ id: 1, name: "A", email: "a@x.com", status: "Active" }], total: 1 } } }], discovered: { byResource: {} } };
  const deepForms = [{ resource: "contacts", path: "/api/contacts", fields: [
    { name: "name", type: "string", required: true, minLength: 2 },
    { name: "email", type: "email", required: true },
    { name: "status", type: "string", enum: ["Active", "Lead"] },
    { name: "password", type: "string", required: true }, // WRITE-only field, not seen in reads
  ] }];
  const { fused } = fuseReferenceRules(refSuite, deepForms);
  assert.deepEqual(fused, ["/api/contacts"], "matched the observed resource by path");
  const d = refSuite.discovered.byResource["/api/contacts"];
  assert.deepEqual(d.required.sort(), ["email", "name", "password"], "write rules overlaid");
  assert.deepEqual(d.enums.status, ["Active", "Lead"]);
  assert.deepEqual(d.lengths.name, { minLength: 2 });
  assert.ok("password" in refSuite.steps[0].response.body.contacts[0], "write-only field folded into the observed row shape");
});

test("compiled backend ENFORCES the client-recovered rules (violations → 422, valid → 201)", async () => {
  const { clonespec, suite } = buildDeepSpec(FORMS, { target: "fixture-deep" });
  const rules = compileSpec(clonespec, suite);
  const db = new DatabaseSync(":memory:"); db.exec(buildSchemaSql(rules));
  const app = createApp(db, rules);
  const post = (body) => call(app, "POST", "/api/contacts", body);
  const valid = { name: "Ada", email: "ada@x.com", age: 30, status: "Active", website: "https://a.com", zip: "12345" };

  assert.equal((await post(valid)).status, 201, "a valid payload is accepted");
  assert.equal((await post({ ...valid, name: undefined })).status, 422, "missing required name → 422");
  assert.equal((await post({ ...valid, email: "nope" })).status, 422, "bad email → 422");
  assert.equal((await post({ ...valid, name: "A" })).status, 422, "name below minLength → 422");
  assert.equal((await post({ ...valid, age: 10 })).status, 422, "age below min → 422");
  assert.equal((await post({ ...valid, age: 200 })).status, 422, "age above max → 422");
  assert.equal((await post({ ...valid, status: "Xyz" })).status, 422, "status out of enum → 422");
  assert.equal((await post({ ...valid, zip: "abcde" })).status, 422, "zip failing pattern → 422");
});
