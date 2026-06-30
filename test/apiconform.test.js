// API conformance grading: replay the SAME probe plan against the golden backend and a
// candidate, then score how much OBSERVED backend behavior the candidate reproduces —
// per-step status + response SHAPE (values like ids/timestamps abstracted away), plus
// cross-step invariants inferred from the golden run (fresh id, read-back persistence,
// delete→404, invalid→4xx).

import { test } from "node:test";
import assert from "node:assert/strict";
import { inferInvariants, gradeApiResponses } from "../cloner/lib/apiconform.js";

const golden = [
  { name: "c:list", method: "GET", response: { status: 200, body: { contacts: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }], total: 4 } } },
  { name: "c:create-valid", method: "POST", request: { body: { name: "Probe Name", email: "probe@example.com" } }, response: { status: 201, body: { id: 5, name: "Probe Name", email: "probe@example.com" } }, captured: { newId: 5 } },
  { name: "c:read-created", method: "GET", response: { status: 200, body: { id: 5, name: "Probe Name", email: "probe@example.com" } } },
  { name: "c:delete", method: "DELETE", response: { status: 200, body: { deleted: 5 } } },
  { name: "c:read-deleted", method: "GET", response: { status: 404, body: { error: "Not found" } } },
  { name: "c:create-invalid-empty", method: "POST", request: { body: {} }, response: { status: 422, body: { errors: { name: "Name is required", email: "A valid email is required" } } } },
];

// a faithful candidate behaves identically (a different fresh id is fine)
const goodCandidate = JSON.parse(JSON.stringify(golden));
goodCandidate[1].response.body.id = 9; // fresh id, different value — shape still matches
goodCandidate[1].captured = { newId: 9 };
goodCandidate[2].response.body.id = 9;
goodCandidate[3].response.body.deleted = 9;

test("inferInvariants derives the observed backend behaviors", () => {
  const inv = inferInvariants(golden);
  const kinds = inv.map((i) => i.kind);
  assert.ok(kinds.includes("fresh-id"), "create returns an id greater than the existing rows");
  assert.ok(kinds.includes("readback-persists"), "what you POST can be read back");
  assert.ok(kinds.includes("delete-then-notfound"), "deleted entity 404s");
  assert.ok(kinds.includes("invalid-rejected"), "invalid input is rejected (4xx)");
});

test("does NOT assert an invariant the golden itself violates (a fake API that doesn't persist)", () => {
  // jsonplaceholder-style: POST returns a fresh id, but the entity is never saved → 404.
  const fake = [
    { name: "p:list", method: "GET", response: { status: 200, body: { posts: [{ id: 1 }, { id: 2 }], total: 2 } } },
    { name: "p:create-valid", method: "POST", request: { body: { title: "x" } }, response: { status: 201, body: { id: 101, title: "x" } }, captured: { newId: 101 } },
    { name: "p:read-created", method: "GET", response: { status: 404, body: {} } }, // not persisted
    { name: "p:create-invalid-empty", method: "POST", request: { body: {} }, response: { status: 201, body: { id: 102 } } }, // no validation
  ];
  const kinds = inferInvariants(fake).map((i) => i.kind);
  assert.ok(kinds.includes("fresh-id"), "fresh-id still holds (101 > 2)");
  assert.ok(!kinds.includes("readback-persists"), "must NOT assert persistence the API doesn't have");
  assert.ok(!kinds.includes("invalid-rejected"), "must NOT assert validation the API doesn't do");
});

test("a faithful candidate scores 1.0", () => {
  const r = gradeApiResponses(golden, goodCandidate);
  assert.equal(r.score, 1, `expected 1.0, got ${r.score}; divergences ${JSON.stringify(r.divergences)}`);
  assert.equal(r.divergences.length, 0);
});

test("catches a wrong status (delete didn't actually delete → read-deleted 200)", () => {
  const bad = JSON.parse(JSON.stringify(goodCandidate));
  bad[4].response = { status: 200, body: { id: 9, name: "Probe Name", email: "probe@example.com" } };
  const r = gradeApiResponses(golden, bad);
  assert.ok(r.score < 1);
  assert.ok(r.divergences.some((d) => d.step === "c:read-deleted" && /status|delete/.test(JSON.stringify(d))), `expected a read-deleted divergence, got ${JSON.stringify(r.divergences)}`);
});

test("catches a wrong response SHAPE", () => {
  const bad = JSON.parse(JSON.stringify(goodCandidate));
  bad[0].response.body = { items: [{ id: 1 }] }; // wrong key (items vs contacts), no total
  const r = gradeApiResponses(golden, bad);
  assert.ok(r.divergences.some((d) => d.step === "c:list" && /shape/.test(d.kind)), `expected a list shape divergence, got ${JSON.stringify(r.divergences)}`);
});

test("catches a broken invariant (id not fresh — create returns an existing id)", () => {
  const bad = JSON.parse(JSON.stringify(goodCandidate));
  bad[1].response.body.id = 2; // collides with an existing row
  bad[1].captured = { newId: 2 };
  bad[2].response.body.id = 2;
  const r = gradeApiResponses(golden, bad);
  assert.ok(r.divergences.some((d) => /fresh-id/.test(d.kind)), `expected a fresh-id invariant divergence, got ${JSON.stringify(r.divergences)}`);
});
