// buildApiProbePlan turns a recovered CloneSpec into an ORDERED API request battery that
// actively exercises the backend: a CRUD lifecycle (create→read→update→delete→confirm-404)
// plus validation + filter cases, with captured variables threaded between steps and every
// mutating step tagged so the runner can enforce isolation/read-only safety.

import { test } from "node:test";
import assert from "node:assert/strict";
import { buildApiProbePlan } from "../cloner/lib/apiprobe.js";

// fixture-shaped CloneSpec (a Contacts CRUD API)
const spec = {
  apiContract: [
    { method: "GET", path: "/api/contacts", query: ["status", "q"], request: null, responses: { 200: "{ contacts: T[], total: number }" } },
    { method: "POST", path: "/api/contacts", query: [], request: "{ name: string, email: string, company: string, status: string, notes: string }", responses: { 201: "{ id: number }", 422: "{ errors: T }" } },
    { method: "GET", path: "/api/contacts/:id", query: [], request: null, responses: { 200: "{ id: number }", 404: "{ error: string }" } },
    { method: "PUT", path: "/api/contacts/:id", query: [], request: "{ name: string }", responses: { 200: "{ id: number }", 422: "{ errors: T }" } },
    { method: "DELETE", path: "/api/contacts/:id", query: [], request: null, responses: { 200: "{ deleted: number }", 404: "{ error: string }" } },
  ],
  dataModel: [{ name: "Contact", sources: ["api"], fields: [{ name: "name", type: "string" }, { name: "email", type: "string" }, { name: "company", type: "string" }, { name: "status", type: "string" }, { name: "notes", type: "string" }] }],
  seedState: { collections: [{ path: "/api/contacts", total: 4, nextId: 5, idsObserved: [1, 2, 3, 4], fieldDistributions: { status: { Active: 2, Lead: 1, Archived: 1 } }, filteredObservations: [{ query: "status=Lead", count: 1 }] }] },
  validation: { endpoints: [{ method: "POST", path: "/api/contacts", status: 422, fields: ["name", "email"], shape: "{ errors: { name, email } }" }], errorElements: { selector: "[data-error]", fields: ["name", "email"] }, noValidateForms: true, flow: "..." },
};

test("emits a full CRUD lifecycle with a captured id threaded through", () => {
  const plan = buildApiProbePlan(spec);
  const names = plan.map((s) => s.name);
  // lifecycle present and ordered: create before read/update/delete before confirm-404
  for (const k of ["list", "create-valid", "read-created", "update", "delete", "read-deleted"]) {
    assert.ok(names.some((n) => n.includes(k)), `missing lifecycle step: ${k} (got ${names.join(",")})`);
  }
  const create = plan.find((s) => s.name.includes("create-valid"));
  assert.equal(create.method, "POST");
  assert.equal(create.mutates, true);
  assert.ok(create.capture && Object.values(create.capture)[0] === "id", "create must capture the new id");
  const capturedVar = Object.keys(create.capture)[0];
  const readCreated = plan.find((s) => s.name.includes("read-created"));
  assert.match(readCreated.path, new RegExp(`\\{${capturedVar}\\}`), "read-created must template the captured id");
  // ordering: create index < read/update/delete < read-deleted
  const idx = (k) => names.findIndex((n) => n.includes(k));
  assert.ok(idx("create-valid") < idx("delete") && idx("delete") < idx("read-deleted"));
});

test("synthesizes a VALID body from the data model (email-shaped, enum-valid status)", () => {
  const create = buildApiProbePlan(spec).find((s) => s.name.includes("create-valid"));
  assert.match(create.body.email, /@.+\./, "email field gets an email-shaped value");
  assert.ok(create.body.name && typeof create.body.name === "string");
  // status must be one of the observed enum values, not a random string
  assert.ok(["Active", "Lead", "Archived"].includes(create.body.status), `status should be a valid enum, got ${create.body.status}`);
  // content-free: not the site's real seeded names
  assert.ok(!/Ada|Turing|Hopper/.test(JSON.stringify(create.body)));
});

test("emits validation, malformed-body, missing-id, and filter probes", () => {
  const plan = buildApiProbePlan(spec);
  const names = plan.map((s) => s.name);
  assert.ok(names.some((n) => n.includes("invalid")), "an invalid-create (422) probe");
  const malformed = plan.find((s) => s.name.includes("malformed"));
  assert.ok(malformed && typeof malformed.body === "string", "malformed probe sends a raw string body (→400)");
  assert.ok(names.some((n) => n.includes("missing-id") || n.includes("notfound")), "a missing-id (404) probe");
  const filter = plan.find((s) => /filter/.test(s.name));
  assert.ok(filter && /status=/.test(filter.path), "a filter probe using an observed field value");
});

test("read-only mode emits NO mutating steps", () => {
  const plan = buildApiProbePlan(spec, { allowMutations: false });
  assert.ok(plan.length > 0, "still emits read probes");
  assert.equal(plan.filter((s) => s.mutates).length, 0, "no POST/PUT/DELETE when mutations disallowed");
});
