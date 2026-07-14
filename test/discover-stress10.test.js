// STRESS10 regression — the query-semantics trio batch 9 found false-green (page-number pagination, numeric
// range filter, multi-value IN filter) now recovered + enforced, PLUS the clamp[c,c] regression guard: a
// constant server-set numeric field must NOT be mis-mined as a degenerate clamp.
import { test } from "node:test";
import assert from "node:assert/strict";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { discoverResource, buildLearnedModel } from "../cloner/discover.js";
import * as SO from "../cloner/lib/discover/stress-oracles.js";

async function withOracle(make, fn) { const s = make(); await new Promise((r) => s.listen(0, r)); const base = `http://localhost:${s.address().port}`; try { return await fn(base, httpResponder(base)); } finally { s.close(); } }
const listOf = (b) => Array.isArray(b) ? b : Array.isArray(b?.items) ? b.items : Array.isArray(b?.data) ? b.data : null;

test("page — pages: ?page=N pagination (size 3) recovered + enforced", async () => {
  await withOracle(SO.createPagesOracle, async (base, R) => {
    const res = { ...SO.PAGES, validSample: SO.PAGES.sample };
    const o = await discoverResource(R, res, { random: 8 });
    const pg = o.behaviors.find((b) => b.type === "pagination" && b.subtype === "page");
    assert.ok(pg && pg.size === 3, "recovered page-number pagination, size 3");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    for (let i = 0; i < 8; i++) await M({ method: "POST", path: "/pages", body: { title: "t" + i } });
    assert.equal(listOf((await M({ method: "GET", path: "/pages?page=1" })).body).length, 3, "page 1 → 3 items");
    const p2 = listOf((await M({ method: "GET", path: "/pages?page=2" })).body);
    assert.equal(p2.length, 3, "page 2 → 3 items");
    assert.equal(p2[0].title, "t3", "page 2 starts at item 4 (skip 3, not skip 2)");
  });
});

test("range — products3: ?minPrice/?maxPrice range filter recovered + enforced", async () => {
  await withOracle(SO.createProducts3Oracle, async (base, R) => {
    const res = { ...SO.PRODUCTS3, validSample: SO.PRODUCTS3.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "range-filter" && b.field === "price" && b.bound === "min"), "recovered minPrice");
    assert.ok(o.behaviors.some((b) => b.type === "range-filter" && b.field === "price" && b.bound === "max"), "recovered maxPrice");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    for (const p of [10, 30, 60, 90, 120]) await M({ method: "POST", path: "/products3", body: { name: "x", price: p } });
    assert.equal(listOf((await M({ method: "GET", path: "/products3?minPrice=50&maxPrice=100" })).body).length, 2, "50..100 → 60,90");
  });
});

test("IN — tickets2: ?status=a,b multi-value filter recovered + enforced", async () => {
  await withOracle(SO.createTickets2Oracle, async (base, R) => {
    const res = { ...SO.TICKETS2, validSample: SO.TICKETS2.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "list-filter" && b.field === "status" && b.multi), "recovered a comma-split IN filter");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    for (const st of ["open", "closed", "pending", "open", "closed"]) await M({ method: "POST", path: "/tickets2", body: { title: "t", status: st } });
    assert.equal(listOf((await M({ method: "GET", path: "/tickets2?status=open,closed" })).body).length, 4, "open OR closed → 4");
    assert.equal(listOf((await M({ method: "GET", path: "/tickets2?status=open" })).body).length, 2, "single value still works");
  });
});

test("clamp guard + array-length — albums: no degenerate clamp; trackCount recovered as count(tracks)", async () => {
  await withOracle(SO.createAlbumsOracle, async (base, R) => {
    const o = await discoverResource(R, { ...SO.ALBUMS, validSample: SO.ALBUMS.sample }, { random: 8 });
    assert.ok(!o.behaviors.some((b) => b.type === "clamp"), "no degenerate clamp on a constant-output field");
    assert.equal(o.behaviors.find((b) => b.target === "trackCount")?.spec?.t, "arraylen", "trackCount recovered as an array-length computed (array variation makes it vary, not a constant)");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
  });
});
