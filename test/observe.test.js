// Seed-state + validation inference: turn observed network + DOM into the concrete pins
// the one-shot brief needs so a fresh agent stops GUESSING seed counts and the 422 render
// (the two things that make the validation probes capture-fail).

import { test } from "node:test";
import assert from "node:assert/strict";
import { inferSeedState, inferValidation } from "../cloner/lib/observe.js";

// fixture-shaped network: unfiltered list (4), a status filter (1 Lead), a 422, a create.
const net = [
  {
    method: "GET", url: "/api/contacts", status: 200,
    responseBody: {
      contacts: [
        { id: 1, name: "A", status: "Active" },
        { id: 2, name: "B", status: "Lead" },
        { id: 3, name: "C", status: "Active" },
        { id: 4, name: "D", status: "Archived" },
      ],
      total: 4,
    },
  },
  { method: "GET", url: "/api/contacts?status=Lead", status: 200, responseBody: { contacts: [{ id: 2, name: "B", status: "Lead" }], total: 1 } },
  { method: "POST", url: "/api/contacts", status: 422, responseBody: { errors: { name: "Name is required", email: "A valid email is required" } } },
  { method: "POST", url: "/api/contacts", status: 201, responseBody: { id: 5, name: "New", status: "Lead" } },
];

test("inferSeedState pins total, nextId, and the status distribution from the unfiltered list", () => {
  const seed = inferSeedState(net);
  const col = seed.collections.find((c) => c.path === "/api/contacts");
  assert.ok(col, "expected a /api/contacts collection");
  assert.equal(col.total, 4);
  assert.equal(col.nextId, 5, "next id must be max observed id + 1 so create-id probes match");
  assert.deepEqual(col.fieldDistributions.status, { Active: 2, Lead: 1, Archived: 1 });
  // content hygiene: unique-valued fields (id, name) must NOT be dumped into the spec
  assert.equal(col.fieldDistributions.name, undefined, "unique fields must not leak as a distribution");
  assert.equal(col.fieldDistributions.id, undefined);
  // the filtered observation is recorded so the agent knows ?status=Lead yields exactly 1
  assert.ok(col.filteredObservations.some((o) => o.query.includes("status=Lead") && o.count === 1));
});

test("inferValidation pins the 422 endpoint, its error fields, and the render flow", () => {
  const trees = [
    {
      tag: "form", classes: ["card"], noValidate: true, children: [
        { tag: "div", classes: ["field"], children: [{ tag: "div", classes: ["error"], dataError: "name" }] },
        { tag: "div", classes: ["field"], children: [{ tag: "div", classes: ["error"], dataError: "email" }] },
        { tag: "div", classes: ["field"], children: [{ tag: "div", classes: ["error"], dataError: "company" }] },
      ],
    },
  ];
  const v = inferValidation(net, trees);
  const ep = v.endpoints.find((e) => e.path === "/api/contacts" && e.status === 422);
  assert.ok(ep, "expected a 422 endpoint");
  assert.deepEqual(ep.fields.sort(), ["email", "name"]);
  // error elements + field mapping recovered from the DOM
  assert.deepEqual(v.errorElements.fields.sort(), ["company", "email", "name"]);
  assert.equal(v.noValidateForms, true, "novalidate form ⇒ submit goes to the server, not client-side block");
  assert.match(v.flow, /422/);
});

test("no API ⇒ empty inference (client-side apps fall back to skeleton counts)", () => {
  assert.deepEqual(inferSeedState([]).collections, []);
  assert.deepEqual(inferValidation([], []).endpoints, []);
});
