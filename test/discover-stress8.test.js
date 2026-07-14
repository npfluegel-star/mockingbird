// STRESS8 regression — the two false-greens batch 8 found: out-of-BODY metadata (a list total in an
// X-Total-Count response header, previously invisible — headers weren't captured at all), and zero-as-
// sentinel (limit=0 → -1, previously invisible because the numeric sweep never sent 0). Clamp/truncate/
// step-round already surface as contentGaps (value-mangling); zero must now surface too, not false-green.
import { test } from "node:test";
import assert from "node:assert/strict";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { discoverResource, buildLearnedModel } from "../cloner/discover.js";
import * as SO from "../cloner/lib/discover/stress-oracles.js";

async function withOracle(make, fn) { const s = make(); await new Promise((r) => s.listen(0, r)); const base = `http://localhost:${s.address().port}`; try { return await fn(base, httpResponder(base)); } finally { s.close(); } }

test("D — feed2: list total in an X-Total-Count HEADER recovered + reproduced, converges", async () => {
  await withOracle(SO.createFeed2Oracle, async (base, R) => {
    const res = { ...SO.FEED2, validSample: SO.FEED2.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "list-count-header"), "recovered the count header");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    for (let i = 0; i < 3; i++) await M({ method: "POST", path: "/feed2", body: { title: "t" } });
    const resp = await M({ method: "GET", path: "/feed2" });
    const hdr = Object.entries(resp.headers || {}).find(([k, v]) => /count|total/i.test(k) && Number(v) === 3);
    assert.ok(hdr, "learned model returns the list total in a header");
  });
});

test("C — quotas: zero-as-sentinel (limit=0 → -1) recovered + enforced, converges", async () => {
  await withOracle(SO.createQuotasOracle, async (base, R) => {
    const res = { ...SO.QUOTAS, validSample: SO.QUOTAS.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "zero-sentinel" && b.target === "limit"), "recovered limit: 0 → -1");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    assert.equal((await M({ method: "POST", path: "/quotas", body: { name: "x", limit: 0 } })).body.limit, -1, "0 → -1");
    assert.equal((await M({ method: "POST", path: "/quotas", body: { name: "x", limit: 50 } })).body.limit, 50, "non-zero honored");
  });
});

test("no regression: products still recovers the 3-tier piecewise discount with 0 in the sweep", async () => {
  await withOracle(SO.createProductsOracle, async (base, R) => {
    const o = await discoverResource(R, { ...SO.PRODUCTS, validSample: SO.PRODUCTS.sample }, { random: 8 });
    assert.equal(o.behaviors.find((b) => b.target === "discount")?.spec?.t, "piece", "piecewise discount survives the 0 probe");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
  });
});
