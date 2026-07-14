// STRESS2 regression — validation/relational dimensions the metric couldn't SEE (rules never probed were
// silently missed). Each test is the ENFORCEMENT killer test: after discovery, fire a rule-VIOLATING
// request at the learned model; it must reject exactly what the target rejects. That directly closes the
// "target 422 / model 201" silent misses. Plus: coupons stays HONESTLY LOUD (an unlearnable pattern is a
// residual, never false green).
import { test } from "node:test";
import assert from "node:assert/strict";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { discoverResource, buildLearnedModel } from "../cloner/discover.js";
import * as SO from "../cloner/lib/discover/stress-oracles.js";

async function withOracle(make, fn) { const s = make(); await new Promise((r) => s.listen(0, r)); const base = `http://localhost:${s.address().port}`; try { return await fn(base, httpResponder(base)); } finally { s.close(); } }
const enforce = async (base, model, path, body) => {
  const target = (await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).status;
  const m = (await model({ method: "POST", path, body })).status;
  return { target, model: m };
};

test("accounts: min-length + compound uniqueness recovered, enforced, and converges", async () => {
  await withOracle(SO.createAccountsOracle, async (base, R) => {
    const res = { ...SO.ACCOUNTS, validSample: SO.ACCOUNTS.sample };
    const o = await discoverResource(R, res, { random: 10 });
    assert.equal(o.behaviors.find((b) => b.target === "password" && b.type === "rejected-value")?.bound, "minLength");
    assert.ok(o.behaviors.some((b) => b.type === "uniqueness" && b.compound && b.fields.join("+") === "email+tenant"), "compound key email+tenant");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    const e = await enforce(base, M, "/accounts", { email: "x@y.z", tenant: "t", password: "short" });
    assert.equal(e.model, 422, "learned model enforces min-length (no longer target 422 / model 201)");
  });
});

test("shipments: enum-conditional fee + cross-field ordering recovered, enforced, converges", async () => {
  await withOracle(SO.createShipmentsOracle, async (base, R) => {
    const res = { ...SO.SHIPMENTS, validSample: SO.SHIPMENTS.sample };
    const o = await discoverResource(R, res, { random: 12 });
    assert.match(o.behaviors.find((b) => b.target === "fee")?.formula || "", /express:15/, "enum-conditional fee");
    assert.ok(o.behaviors.some((b) => b.type === "cross-field" && b.left === "deliverBy" && b.right === "shipDate"), "deliverBy>shipDate");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    const e = await enforce(base, M, "/shipments", { method: "standard", shipDate: "2024-05-01", deliverBy: "2024-01-01" });
    assert.equal(e.model, 422, "learned model enforces the cross-field ordering");
  });
});

test("profiles: nested objects/arrays deep-compared (no longer blind), converges", async () => {
  await withOracle(SO.createProfilesOracle, async (base, R) => {
    const o = await discoverResource(R, { ...SO.PROFILES, validSample: SO.PROFILES.sample }, { random: 8 });
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
  });
});

test("coupons (unlearnable pattern): stays HONESTLY LOUD — residual > 0, never false green", async () => {
  await withOracle(SO.createCouponsOracle, async (base, R) => {
    const o = await discoverResource(R, { ...SO.COUPONS, validSample: SO.COUPONS.sample }, { random: 10 });
    assert.ok(o.ruleResidual > 0, "a pattern the engine can't reproduce shows as residual, not silent convergence");
  });
});
