// Read the results of the DISCOVERY probes into a concrete map of the backend's input
// contract — which fields are required, the enum domains, foreign keys, and hidden uniqueness
// rules — plus a coverage ledger quantifying how much of the input space is now KNOWN (Tier-1)
// vs still guessed (Tier-3).

import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeProbeResults } from "../cloner/lib/apicoverage.js";

// results as runApiPlan would produce them (discover tag preserved + response)
const steps = [
  { name: "c:discover-required-name", discover: { kind: "required", field: "name" }, response: { status: 422, body: { errors: { name: "Name is required" } } } },
  { name: "c:discover-required-email", discover: { kind: "required", field: "email" }, response: { status: 422, body: { errors: { email: "A valid email is required" } } } },
  { name: "c:discover-required-company", discover: { kind: "required", field: "company" }, response: { status: 201, body: { id: 9 } } }, // optional → accepted
  { name: "c:discover-enum-status", discover: { kind: "enum", field: "status", domain: ["Lead", "Active", "Archived"] }, response: { status: 422, body: { errors: { status: "Unknown status" } } } },
  { name: "c:discover-fk-companyId", discover: { kind: "fk", field: "companyId" }, response: { status: 422, body: { errors: { companyId: "Unknown company" } } } },
  { name: "c:discover-unique-seed", discover: { kind: "unique-seed", field: "email" }, response: { status: 201, body: { id: 10 } } },
  { name: "c:discover-unique-dup", discover: { kind: "unique", field: "email" }, response: { status: 422, body: { errors: { email: "Email already in use" } } } },
];

test("recovers required fields, enum domains, FKs, and the hidden uniqueness rule", () => {
  const { discovered } = analyzeProbeResults(steps);
  assert.deepEqual(discovered.required.sort(), ["email", "name"]);
  assert.ok(discovered.optional.includes("company"), "an omittable field is recorded as optional");
  assert.deepEqual(discovered.enums.status, ["Lead", "Active", "Archived"]);
  assert.deepEqual(discovered.foreignKeys, ["companyId"]);
  assert.deepEqual(discovered.unique, ["email"], "the hidden email-uniqueness rule is discovered");
});

test("emits a coverage ledger quantifying what's now KNOWN", () => {
  const { coverage } = analyzeProbeResults(steps);
  assert.equal(coverage.requiredFieldsKnown, 3, "3 fields probed for required/optional");
  assert.equal(coverage.enumsMapped, 1);
  assert.equal(coverage.foreignKeysFound, 1);
  assert.equal(coverage.uniqueRulesFound, 1);
});

test("no discovery probes → empty result, no crash", () => {
  const r = analyzeProbeResults([{ name: "c:list", response: { status: 200, body: {} } }]);
  assert.deepEqual(r.discovered.required, []);
  assert.equal(r.coverage.requiredFieldsKnown, 0);
});
