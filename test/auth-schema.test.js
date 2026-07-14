// WIDENING: auth-gated schemas. A token (Bearer / API-key header) must reach the schema fetch +
// introspection so a protected OpenAPI/GraphQL can be recovered (read-only). Proven with a local
// fixture that 401s without the token and serves the spec with it.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { fetchSchema, openApiToForms } from "../cloner/schema-probe.js";
import { buildAuthHeaders } from "../cloner/deep-crack.js";

const SPEC = JSON.stringify({
  openapi: "3.0.0",
  paths: { "/widgets": { post: { requestBody: { content: { "application/json": { schema: { type: "object", required: ["name"], properties: { name: { type: "string" }, tier: { type: "string", enum: ["free", "pro"] } } } } } } } } },
});

let server, base;
before(async () => {
  server = http.createServer((req, res) => {
    // gate on a Bearer token OR an X-API-Key header
    const ok = req.headers.authorization === "Bearer s3cret" || req.headers["x-api-key"] === "k3y";
    if (!ok) { res.writeHead(401, { "Content-Type": "application/json" }); return res.end('{"error":"unauthorized"}'); }
    res.writeHead(200, { "Content-Type": "application/json" }); res.end(SPEC);
  });
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

test("without a token, the gated schema is NOT recovered (401)", async () => {
  const found = await fetchSchema(base, { schemaUrl: base + "/openapi.json" });
  assert.equal(found, null, "401 → no schema (honest: auth-gated)");
});

test("with a Bearer token, the gated schema IS recovered", async () => {
  const found = await fetchSchema(base, { schemaUrl: base + "/openapi.json", headers: { Authorization: "Bearer s3cret" } });
  assert.ok(found && found.kind === "openapi", "token unlocked the schema");
  const by = Object.fromEntries(openApiToForms(found.doc)[0].fields.map((f) => [f.name, f]));
  assert.ok(by.name && by.name.required, "recovered rules through the auth wall");
  assert.deepEqual(by.tier.enum, ["free", "pro"]);
});

test("an arbitrary header (X-API-Key) also works", async () => {
  const found = await fetchSchema(base, { schemaUrl: base + "/openapi.json", headers: { "X-API-Key": "k3y" } });
  assert.ok(found && found.kind === "openapi", "api-key header unlocked the schema");
});

test("buildAuthHeaders: --token → Bearer; scheme preserved; --header parsed", () => {
  assert.deepEqual(buildAuthHeaders({ token: "abc" }), { Authorization: "Bearer abc" }, "bare token → Bearer");
  assert.deepEqual(buildAuthHeaders({ token: "Token xyz" }), { Authorization: "Token xyz" }, "explicit scheme preserved");
  assert.deepEqual(buildAuthHeaders({ headers: { "X-API-Key": "k3y" } }), { "X-API-Key": "k3y" }, "arbitrary header");
});
