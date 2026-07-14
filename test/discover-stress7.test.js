// STRESS7 regression — the two false-greens batch 7 found: envelope COUNT-VALUE semantics (a `total` that
// is the FULL store count, not the filtered match — the value was stripped before diffing), and CONDITIONAL
// field presence + boolean input variation (a field returned only when a boolean gate holds). Assertions are
// accumulation-immune (relative to the model's own baseline), since the live target carries the whole run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { discoverResource, buildLearnedModel } from "../cloner/discover.js";
import * as SO from "../cloner/lib/discover/stress-oracles.js";

async function withOracle(make, fn) { const s = make(); await new Promise((r) => s.listen(0, r)); const base = `http://localhost:${s.address().port}`; try { return await fn(base, httpResponder(base)); } finally { s.close(); } }
const listOf = (b) => Array.isArray(b) ? b : Array.isArray(b?.items) ? b.items : Array.isArray(b?.data) ? b.data : null;

test("A — catalog2: envelope total = FULL store count (not filtered) recovered + enforced", async () => {
  await withOracle(SO.createCatalog2Oracle, async (base, R) => {
    const res = { ...SO.CATALOG2, validSample: SO.CATALOG2.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "list-envelope" && (b.meta || []).some((m) => m.kind === "count-total")), "recovered total as the FULL store count");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    for (const c of ["a", "a", "b", "a", "b"]) await M({ method: "POST", path: "/catalog2", body: { name: "x", category: c } });
    const baseTotal = (await M({ method: "GET", path: "/catalog2" })).body.total;
    const filt = (await M({ method: "GET", path: "/catalog2?category=a" })).body;
    assert.equal(baseTotal, 5);
    assert.equal(filt.total, 5, "total stays the FULL count under a filter");
    assert.equal(listOf(filt).length, 3, "while the items drop to the filtered subset");
  });
});

test("B — products2: conditional field presence (salePrice only when onSale) + boolean vary, converges", async () => {
  await withOracle(SO.createProducts2Oracle, async (base, R) => {
    const res = { ...SO.PRODUCTS2, validSample: SO.PRODUCTS2.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "conditional-field" && b.target === "salePrice" && b.whenField === "onSale"), "recovered salePrice present only when onSale");
    assert.ok(o.behaviors.some((b) => b.type === "computed" && b.target === "salePrice"), "recovered salePrice value = round2(price*0.8)");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    const on = (await M({ method: "POST", path: "/products2", body: { name: "x", price: 10, onSale: true } })).body;
    const off = (await M({ method: "POST", path: "/products2", body: { name: "x", price: 10, onSale: false } })).body;
    assert.equal(on.salePrice, 8, "salePrice present + computed when onSale=true");
    assert.ok(!("salePrice" in off), "salePrice absent when onSale=false");
  });
});
