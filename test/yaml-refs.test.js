// Consistent YAML / multi-file recovery + templated collection paths:
//  A — the `yaml` lib parses anchor/alias YAML the hand-rolled parser chokes on
//  B — external-file $refs are fetched + inlined (multi-file specs)
//  C — a path-param collection root (/{entity_type}) becomes a callable /entity_type route

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { fetchSchema, openApiToForms } from "../cloner/schema-probe.js";

test("C: templated collection root /{entity_type} → callable /entity_type resource", () => {
  const doc = { openapi: "3.0.0", paths: { "/{entity_type}": { post: { requestBody: { content: { "application/json": { schema: { type: "object", required: ["name"], properties: { name: { type: "string" } } } } } } } } } };
  const forms = openApiToForms(doc);
  assert.equal(forms[0].path, "/entity_type", "braces stripped → callable static route");
  assert.equal(forms[0].resource, "entity_type");
});

let server, base;
const FILES = {};
before(async () => {
  server = http.createServer((req, res) => { const b = FILES[req.url]; if (b == null) { res.writeHead(404); return res.end(); } res.writeHead(200, { "Content-Type": "text/plain" }); res.end(b); });
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

test("A: anchor/alias YAML (hand-roll fails) is parsed by the yaml lib → fields recovered", async () => {
  FILES["/anchor.yaml"] = `openapi: 3.0.0
components:
  schemas:
    Base: &base
      type: object
      required: [name]
      properties:
        name: { type: string }
        status: { type: string, enum: [a, b] }
paths:
  /widgets:
    post:
      requestBody:
        content:
          application/json:
            schema: *base
`;
  const found = await fetchSchema(base, { schemaUrl: base + "/anchor.yaml" });
  assert.ok(found && found.kind === "openapi", "parsed as openapi via the yaml lib");
  const by = Object.fromEntries((openApiToForms(found.doc)[0]?.fields || []).map((f) => [f.name, f]));
  assert.ok(by.name && by.name.required, "alias-expanded (*base) schema recovered — name required");
  assert.deepEqual(by.status.enum, ["a", "b"], "enum from the aliased schema");
});

test("B: an external-file $ref is fetched + inlined (multi-file spec)", async () => {
  FILES["/main.yaml"] = `openapi: 3.0.0
paths:
  /orders:
    post:
      requestBody:
        content:
          application/json:
            schema:
              $ref: './schemas/order.yaml'
`;
  FILES["/schemas/order.yaml"] = `type: object
required: [total]
properties:
  total: { type: number }
  email: { type: string, format: email }
`;
  const found = await fetchSchema(base, { schemaUrl: base + "/main.yaml" });
  const by = Object.fromEntries((openApiToForms(found.doc)[0]?.fields || []).map((f) => [f.name, f]));
  assert.ok(by.total && by.total.required, "external-file schema resolved — total required");
  assert.equal(by.email.type, "email", "nested field from the external file recovered");
});

test("B2: a nested external $ref (file → another file) resolves relative to the referrer", async () => {
  FILES["/a/root.yaml"] = `openapi: 3.0.0
paths:
  /things:
    post:
      requestBody:
        content:
          application/json:
            schema:
              $ref: './parts/thing.yaml'
`;
  FILES["/a/parts/thing.yaml"] = `type: object
required: [label]
properties:
  label: { type: string }
  owner: { $ref: '../shared/owner.yaml' }
`;
  FILES["/a/shared/owner.yaml"] = `type: object
properties:
  handle: { type: string }
`;
  const found = await fetchSchema(base, { schemaUrl: base + "/a/root.yaml" });
  const by = Object.fromEntries((openApiToForms(found.doc)[0]?.fields || []).map((f) => [f.name, f]));
  assert.ok(by.label && by.label.required, "first external file resolved");
  assert.ok(by.owner, "second-level external ref (../shared/owner.yaml) resolved relative to its referrer");
});
