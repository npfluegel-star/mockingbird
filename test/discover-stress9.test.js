// STRESS9 regression — RECOVERY of the parametric value-mangling self-transforms that earlier only surfaced
// as contentGaps: clamp[min,max], truncate[length], step-round[step,mode] (zero-sentinel lives in stress8).
// These look honored on normal values but mangle extremes; the engine now recovers the PARAM and a clone
// reproduces them. Mangled fields are `required` so the self-transform is isolated from a default-when-absent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { discoverResource, buildLearnedModel } from "../cloner/discover.js";
import * as SO from "../cloner/lib/discover/stress-oracles.js";

async function withOracle(make, fn) { const s = make(); await new Promise((r) => s.listen(0, r)); const base = `http://localhost:${s.address().port}`; try { return await fn(base, httpResponder(base)); } finally { s.close(); } }

test("clamp — ratings: rating clamped to [1,5] recovered + enforced, converges", async () => {
  await withOracle(SO.createRatingsOracle, async (base, R) => {
    const res = { ...SO.RATINGS, validSample: SO.RATINGS.sample };
    const o = await discoverResource(R, res, { random: 8 });
    const c = o.behaviors.find((b) => b.type === "clamp" && b.target === "rating");
    assert.ok(c && c.min === 1 && c.max === 5, "recovered clamp [1,5]");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    assert.equal((await M({ method: "POST", path: "/ratings", body: { title: "t", rating: 10 } })).body.rating, 5, "10 → 5");
    assert.equal((await M({ method: "POST", path: "/ratings", body: { title: "t", rating: -3 } })).body.rating, 1, "-3 → 1");
    assert.equal((await M({ method: "POST", path: "/ratings", body: { title: "t", rating: 4 } })).body.rating, 4, "in-range honored");
  });
});

test("truncate — bios: bio truncated to 20 chars recovered + enforced, converges", async () => {
  await withOracle(SO.createBiosOracle, async (base, R) => {
    const res = { ...SO.BIOS, validSample: SO.BIOS.sample };
    const o = await discoverResource(R, res, { random: 8 });
    const t = o.behaviors.find((b) => b.type === "truncate" && b.target === "bio");
    assert.ok(t && t.length === 20, "recovered truncate to 20");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    const r = await M({ method: "POST", path: "/bios", body: { name: "x", bio: "x".repeat(50) } });
    assert.equal(r.body.bio.length, 20, "long bio truncated to 20");
  });
});

test("combo — profiles5: transform + default-when-absent on an OPTIONAL field, both recovered (no required dodge)", async () => {
  await withOracle(SO.createProfiles5Oracle, async (base, R) => {
    const res = { ...SO.PROFILES5, validSample: SO.PROFILES5.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "transform" && b.target === "phone" && b.fn === "digitsOnly"), "transform-when-present recovered");
    assert.ok(o.behaviors.some((b) => b.type === "default" && b.target === "phone" && b.mangled), "default-when-absent ALSO recovered (the combo)");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    assert.equal((await M({ method: "POST", path: "/profiles5", body: { name: "a", phone: "(555) 111-2222" } })).body.phone, "5551112222", "digits-only when present");
    assert.equal((await M({ method: "POST", path: "/profiles5", body: { name: "a" } })).body.phone, "", "default '' when absent");
  });
});

test("combo ordering — codes: NON-idempotent transform (upper) + lowercase default; default used verbatim", async () => {
  await withOracle(SO.createCodesOracle, async (base, R) => {
    const res = { ...SO.CODES, validSample: SO.CODES.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "transform" && b.target === "code" && b.fn === "upper"), "transform=upper recovered");
    assert.ok(o.behaviors.some((b) => b.type === "default" && b.target === "code" && b.mangled), "default-when-absent recovered");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    assert.equal((await M({ method: "POST", path: "/codes", body: { label: "x", code: "abc" } })).body.code, "ABC", "present → upper-cased");
    // THE ordering proof: filling the default BEFORE the transform would upper-case it to "N/A"; it must be "n/a"
    assert.equal((await M({ method: "POST", path: "/codes", body: { label: "x" } })).body.code, "n/a", "absent → lowercase default VERBATIM (not re-upper-cased)");
  });
});

test("step-round — orders3: quantity rounded up to nearest 10 recovered + enforced, converges", async () => {
  await withOracle(SO.createOrders3Oracle, async (base, R) => {
    const res = { ...SO.ORDERS3, validSample: SO.ORDERS3.sample };
    const o = await discoverResource(R, res, { random: 8 });
    const sr = o.behaviors.find((b) => b.type === "step-round" && b.target === "quantity");
    assert.ok(sr && sr.step === 10 && sr.mode === "ceil", "recovered step-round ceil/10");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    assert.equal((await M({ method: "POST", path: "/orders3", body: { sku: "s", quantity: 13 } })).body.quantity, 20, "13 → 20");
    assert.equal((await M({ method: "POST", path: "/orders3", body: { sku: "s", quantity: 30 } })).body.quantity, 30, "multiple honored");
  });
});
