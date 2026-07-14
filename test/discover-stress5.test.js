// STRESS5 regression — the write-side + projection + precision dimensions batch 5 found false-green:
// PUT/update-field semantics (N — immutable-after-create, re-derived-on-update), list/detail field
// projection (O), and numeric precision/rounding (P). Each oracle is recoverable EXCEPT one untuned
// dimension; after discovery the learned model must reproduce it (or surface it as a NAMED residual).
import { test } from "node:test";
import assert from "node:assert/strict";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { discoverResource, buildLearnedModel } from "../cloner/discover.js";
import * as SO from "../cloner/lib/discover/stress-oracles.js";

async function withOracle(make, fn) { const s = make(); await new Promise((r) => s.listen(0, r)); const base = `http://localhost:${s.address().port}`; try { return await fn(base, httpResponder(base)); } finally { s.close(); } }
const listOf = (b) => Array.isArray(b) ? b : Array.isArray(b?.items) ? b.items : Array.isArray(b?.data) ? b.data : null;

test("N — accounts2: plan IMMUTABLE on update recovered + enforced, converges", async () => {
  await withOracle(SO.createAccounts2Oracle, async (base, R) => {
    const res = { ...SO.ACCOUNTS2, validSample: SO.ACCOUNTS2.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "immutable" && b.target === "plan"), "recovered plan immutable-after-create");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    const c = (await M({ method: "POST", path: "/accounts2", body: { name: "x", plan: "free" } })).body;
    await M({ method: "PUT", path: `/accounts2/${c.id}`, body: { plan: "pro", name: "y" } });
    const after = (await M({ method: "GET", path: `/accounts2/${c.id}` })).body;
    assert.equal(after.plan, "free", "PUT keeps the original plan (immutable)");
    assert.equal(after.name, "y", "a mutable field still updates");
  });
});

test("N — invoices: computed total RE-DERIVED on update recovered, converges", async () => {
  await withOracle(SO.createInvoicesOracle, async (base, R) => {
    const res = { ...SO.INVOICES, validSample: SO.INVOICES.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "computed" && b.target === "total"), "recovered total = qty*price");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    const c = (await M({ method: "POST", path: "/invoices", body: { qty: 2, price: 10 } })).body;
    assert.equal(c.total, 20);
    const upd = (await M({ method: "PUT", path: `/invoices/${c.id}`, body: { qty: 5 } })).body;
    assert.equal(upd.total, 50, "total re-derives on update");
  });
});

test("O — items: list/detail projection recovered — learned model list returns {id,name}", async () => {
  await withOracle(SO.createItemsOracle, async (base, R) => {
    const res = { ...SO.ITEMS, validSample: SO.ITEMS.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "list-projection"), "recovered the list projection");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    await M({ method: "POST", path: "/items", body: { name: "n", description: "d", price: 3 } });
    const item = listOf((await M({ method: "GET", path: "/items" })).body)[0];
    assert.deepEqual(Object.keys(item).sort(), ["id", "name"], "list projects to {id,name}");
    const detail = (await M({ method: "GET", path: `/items/${item.id}` })).body;
    assert.ok("description" in detail && "price" in detail, "detail view keeps all fields");
  });
});

test("P — parcels: weight rounded to 2dp recovered + enforced, converges", async () => {
  await withOracle(SO.createParcelsOracle, async (base, R) => {
    const res = { ...SO.PARCELS, validSample: SO.PARCELS.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "transform" && b.target === "weight" && b.fn === "round2"), "recovered weight = round2(input)");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    const r = await M({ method: "POST", path: "/parcels", body: { label: "x", weight: 3.14159 } });
    assert.equal(r.body.weight, 3.14, "learned model rounds weight to 2dp");
  });
});

test("no false immutable on a normally-mutable resource (tasks title still updates freely aside from its rules)", async () => {
  await withOracle(SO.createInvoicesOracle, async (base, R) => {
    const o = await discoverResource(R, { ...SO.INVOICES, validSample: SO.INVOICES.sample }, { random: 6 });
    assert.ok(!o.behaviors.some((b) => b.type === "immutable"), "a fully-mutable resource yields no immutable rule");
  });
});
