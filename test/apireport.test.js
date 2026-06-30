// The honest M2e report: a conformance score is never presented without its COVERAGE context
// and a NAMED Tier-3 residue (what we could not observe/reproduce). summarizeRun turns a graded
// run into { conformance, coverage, tier3, summary } so the number means "X% of what we
// observed, over Y% observed coverage; the rest is named, not silently passed".

import { test } from "node:test";
import assert from "node:assert/strict";
import { summarizeRun } from "../cloner/lib/apicoverage.js";

const suite = {
  steps: [
    { name: "c:list", method: "GET", path: "/api/contacts", mutates: false, response: { status: 200, body: { contacts: [], total: 0 } } },
    { name: "c:create-valid", method: "POST", path: "/api/contacts", mutates: true, request: { body: { name: "x", email: "x@y.z" } }, response: { status: 201, body: { id: 5, name: "x", slug: "x", createdAt: "2026-06-30T00:00:00.000Z" } } },
  ],
  discovered: { required: ["name", "email"], optional: ["company"], enums: { status: ["A", "B"] }, foreignKeys: ["companyId"], unique: ["email"] },
  invariants: [{ kind: "fresh-id" }, { kind: "computed-field", field: "slug", from: "name", transform: "slugify" }],
};

test("computes coverage and a named Tier-3 residue, with a one-line summary", () => {
  const r = summarizeRun(suite, 0.92);
  assert.equal(r.conformance, 0.92);
  assert.equal(r.coverage.requiredFields, 2);
  assert.equal(r.coverage.enumsMapped, 1);
  assert.equal(r.coverage.foreignKeys, 1);
  assert.equal(r.coverage.uniqueRules, 1);
  assert.equal(r.coverage.mutationsExercised, true);
  // a server-derived output field we could NOT explain (the timestamp) is named Tier-3
  assert.ok(r.tier3.some((t) => /createdAt|timestamp|server-derived/i.test(t)), `expected the timestamp named Tier-3, got ${JSON.stringify(r.tier3)}`);
  assert.match(r.summary, /conformant/);
  assert.match(r.summary, /coverage/);
});

test("a READ-ONLY run names write semantics as the Tier-3 residue", () => {
  const ro = { steps: [{ name: "c:list", method: "GET", path: "/x", mutates: false, response: { status: 200, body: {} } }], discovered: { required: [], optional: [], enums: {}, foreignKeys: [], unique: [] }, invariants: [] };
  const r = summarizeRun(ro, 1);
  assert.equal(r.coverage.mutationsExercised, false);
  assert.ok(r.tier3.some((t) => /write|create|mutation/i.test(t)), `read-only run must name write semantics as Tier-3, got ${JSON.stringify(r.tier3)}`);
});
