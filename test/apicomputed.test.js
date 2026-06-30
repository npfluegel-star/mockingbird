// Computed-field detection: a server-DERIVED output field (e.g. slug = slugify(name)) is one
// that isn't in the input but is a deterministic FUNCTION of an input field across create
// observations. We detect it by testing a small transform library against (input,output) pairs
// — and we do NOT claim fields we can't explain (timestamps stay Tier-3, named not faked).

import { test } from "node:test";
import assert from "node:assert/strict";
import { detectComputedFields } from "../cloner/lib/apicoverage.js";
import { inferInvariants, gradeApiResponses } from "../cloner/lib/apiconform.js";

const createPairs = [
  { name: "c:create-valid", request: { body: { name: "Probe Name", email: "p@x.io" } }, response: { status: 201, body: { id: 9, name: "Probe Name", email: "p@x.io", slug: "probe-name", createdAt: "2026-06-30T00:00:00.000Z" } } },
  { name: "c:discover-computed", request: { body: { name: "Cf Probe 9!" } }, response: { status: 201, body: { id: 10, name: "Cf Probe 9!", slug: "cf-probe-9", createdAt: "2026-06-30T00:00:01.000Z" } } },
];

test("detects slug = slugify(name); leaves the timestamp un-claimed", () => {
  const cf = detectComputedFields(createPairs);
  const slug = cf.find((c) => c.field === "slug");
  assert.ok(slug, `expected a computed slug, got ${JSON.stringify(cf)}`);
  assert.equal(slug.from, "name");
  assert.equal(slug.transform, "slugify");
  // createdAt is an output-not-in-input but NOT a confirmable transform → not claimed
  assert.ok(!cf.some((c) => c.field === "createdAt"), "a timestamp must not be reported as computed");
});

test("inferInvariants emits a computed-field invariant; grader catches a candidate that omits it", () => {
  const golden = createPairs;
  const inv = inferInvariants(golden).map((i) => i.kind);
  assert.ok(inv.includes("computed-field"), `expected a computed-field invariant, got ${inv}`);
  // a candidate whose create does NOT compute slug correctly must diverge
  const bad = JSON.parse(JSON.stringify(golden));
  bad[0].response.body.slug = "wrong-slug";
  bad[1].response.body.slug = "also-wrong";
  const r = gradeApiResponses(golden, bad);
  assert.ok(r.divergences.some((d) => /computed-field/.test(d.kind)), `expected a computed-field divergence, got ${JSON.stringify(r.divergences)}`);
});
