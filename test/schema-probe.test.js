// DEEP MODE (D3): recover rules from a PUBLISHED schema (OpenAPI/Swagger or GraphQL introspection).
// Both are read-only to fetch; they carry required/enum/format/range/length natively.

import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { openApiToForms, graphqlToForms, yamlToObj } from "../cloner/schema-probe.js";
import { buildDeepSpec } from "../cloner/lib/deep-map.js";
import { compileSpec } from "../cloner/compile-backend.js";
import { buildSchemaSql } from "../cloner/lib/schema.js";
import { createApp } from "../cloner/lib/backend-runtime.js";

const OPENAPI = {
  openapi: "3.0.0",
  paths: {
    "/pets": { post: { requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" } } } } } },
    "/pets/{id}": { get: {} },
  },
  components: { schemas: { Pet: {
    type: "object",
    required: ["name", "email"],
    properties: {
      id: { type: "integer" },
      name: { type: "string", minLength: 2, maxLength: 40 },
      email: { type: "string", format: "email" },
      status: { type: "string", enum: ["available", "pending", "sold"] },
      age: { type: "integer", minimum: 0, maximum: 30 },
      homepage: { type: "string", format: "uri" },
    },
  } } },
};

const INTROSPECTION = { data: { __schema: { types: [
  { kind: "ENUM", name: "Status", enumValues: [{ name: "ACTIVE" }, { name: "ARCHIVED" }] },
  { kind: "INPUT_OBJECT", name: "ContactInput", inputFields: [
    { name: "name", type: { kind: "NON_NULL", name: null, ofType: { kind: "SCALAR", name: "String", ofType: null } } },
    { name: "email", type: { kind: "SCALAR", name: "String", ofType: null } },
    { name: "status", type: { kind: "ENUM", name: "Status", ofType: null } },
    { name: "age", type: { kind: "SCALAR", name: "Int", ofType: null } },
  ] },
] } } };

function call(handler, method, path, body) {
  return new Promise((resolve) => {
    const req = new EventEmitter(); req.method = method; req.url = path; req.headers = {};
    const res = { writeHead(c) { this._c = c; }, end(p) { resolve({ status: this._c, json: p ? JSON.parse(p) : null }); } };
    handler(req, res);
    process.nextTick(() => { if (body !== undefined) req.emit("data", Buffer.from(JSON.stringify(body))); req.emit("end"); });
  });
}

test("openApiToForms recovers required/enum/format/range/length from an OpenAPI schema", () => {
  const forms = openApiToForms(OPENAPI);
  assert.equal(forms.length, 1);
  assert.equal(forms[0].path, "/pets");
  const by = Object.fromEntries(forms[0].fields.map((f) => [f.name, f]));
  assert.equal(by.name.required, true); assert.equal(by.name.minLength, 2); assert.equal(by.name.maxLength, 40);
  assert.equal(by.email.required, true); assert.equal(by.email.type, "email");
  assert.deepEqual(by.status.enum, ["available", "pending", "sold"]);
  assert.equal(by.age.min, 0); assert.equal(by.age.max, 30);
  assert.equal(by.homepage.type, "url");
  assert.ok(!("id" in by), "server-managed id is excluded from input rules");
});

test("openApiToForms captures published example values → realistic seed data", () => {
  const doc = { openapi: "3.0.0", paths: { "/pets": { post: { requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" } } } } } } },
    components: { schemas: { Pet: { type: "object", required: ["name"], properties: { id: { type: "integer" }, name: { type: "string", example: "doggie" }, status: { type: "string", example: "available" } } } } } };
  const forms = openApiToForms(doc);
  const by = Object.fromEntries(forms[0].fields.map((f) => [f.name, f]));
  assert.equal(by.name.example, "doggie", "example value captured");
  // and it flows into the compiled seed
  const { clonespec, suite } = buildDeepSpec(forms, { target: "pets" });
  const rules = compileSpec(clonespec, suite);
  const sql = buildSchemaSql(rules);
  assert.match(sql, /'doggie'/, "the published example seeds the backend (realistic reads)");
});

test("openApiToForms merges allOf/composition (union of properties + required)", () => {
  const doc = { openapi: "3.0.0", paths: { "/orders": { post: { requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Order" } } } } } } },
    components: { schemas: {
      Base: { type: "object", required: ["ref"], properties: { ref: { type: "string" }, createdAt: { type: "string" } } },
      Order: { allOf: [{ $ref: "#/components/schemas/Base" }, { type: "object", required: ["total"], properties: { total: { type: "number" }, email: { type: "string", format: "email" } } }] },
    } } };
  const by = Object.fromEntries(openApiToForms(doc)[0].fields.map((f) => [f.name, f]));
  assert.ok(by.ref && by.createdAt && by.total && by.email, "allOf-composed fields all recovered");
  assert.equal(by.total.required, true); assert.equal(by.email.type, "email");
});

test("yamlToObj parses a well-formed OpenAPI YAML spec (block maps/lists/scalars)", () => {
  const doc = yamlToObj(`openapi: 3.0.0\npaths:\n  /pets:\n    post:\n      requestBody:\n        content:\n          application/json:\n            schema:\n              $ref: "#/components/schemas/Pet"\ncomponents:\n  schemas:\n    Pet:\n      type: object\n      required:\n        - name\n      properties:\n        name:\n          type: string\n          example: doggie\n        status:\n          type: string\n          enum:\n            - available\n            - sold`);
  const by = Object.fromEntries(openApiToForms(doc)[0].fields.map((f) => [f.name, f]));
  assert.equal(by.name.example, "doggie", "YAML scalar + example parsed");
  assert.deepEqual(by.status.enum, ["available", "sold"], "YAML block list parsed as enum");
});

test("graphqlToForms recovers non-null (required) + enums from introspection", () => {
  const forms = graphqlToForms(INTROSPECTION);
  assert.equal(forms.length, 1);
  assert.equal(forms[0].resource, "contact");
  const by = Object.fromEntries(forms[0].fields.map((f) => [f.name, f]));
  assert.equal(by.name.required, true, "NON_NULL → required");
  assert.equal(by.email.required, false, "nullable → optional");
  assert.deepEqual(by.status.enum, ["ACTIVE", "ARCHIVED"], "ENUM domain recovered");
  assert.equal(by.age.type, "number", "Int scalar → number");
});

test("a published-schema recovery compiles into an enforcing backend", async () => {
  const { clonespec, suite } = buildDeepSpec(openApiToForms(OPENAPI), { target: "openapi", ruleSources: ["openapi"] });
  const rules = compileSpec(clonespec, suite);
  const db = new DatabaseSync(":memory:"); db.exec(buildSchemaSql(rules));
  const app = createApp(db, rules);
  const valid = { name: "Rex", email: "r@x.com", status: "available", age: 5, homepage: "https://r.com" };
  assert.equal((await call(app, "POST", "/pets", valid)).status, 201, "valid → 201");
  assert.equal((await call(app, "POST", "/pets", { ...valid, email: "nope" })).status, 422, "bad email → 422");
  assert.equal((await call(app, "POST", "/pets", { ...valid, status: "flying" })).status, 422, "bad enum → 422");
  assert.equal((await call(app, "POST", "/pets", { ...valid, age: 99 })).status, 422, "age above max → 422");
  assert.equal((await call(app, "POST", "/pets", { ...valid, name: undefined })).status, 422, "missing required → 422");
});
