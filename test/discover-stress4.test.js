// STRESS4 regression — the deeper COLLECTION dimension that batch 4 found still false-green after Phase G:
// envelope-wrapped lists (K), default order + default page size (L — the honesty hole where the anti-false-
// positive defenses became false-negatives), and non-enum filter + substring search (M). Each oracle is
// fully recoverable EXCEPT one untuned dimension; after discovery the learned model must reproduce it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { discoverResource, buildLearnedModel } from "../cloner/discover.js";
import * as SO from "../cloner/lib/discover/stress-oracles.js";

async function withOracle(make, fn) { const s = make(); await new Promise((r) => s.listen(0, r)); const base = `http://localhost:${s.address().port}`; try { return await fn(base, httpResponder(base)); } finally { s.close(); } }
const listOf = (b) => Array.isArray(b) ? b : Array.isArray(b?.items) ? b.items : Array.isArray(b?.data) ? b.data : null;

test("K — catalog: enveloped list {items,total} recovered (shape + pagination), converges", async () => {
  await withOracle(SO.createCatalogOracle, async (base, R) => {
    const res = { ...SO.CATALOG, validSample: SO.CATALOG.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "list-envelope" && b.arrayKey === "items"), "recovered the {items,…} envelope");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    for (let i = 0; i < 5; i++) await M({ method: "POST", path: "/catalog", body: { name: "n" + i, price: i } });
    const body = (await M({ method: "GET", path: "/catalog" })).body;
    assert.ok(!Array.isArray(body) && Array.isArray(body.items) && body.total === 5, "learned model reproduces the envelope shape {items,total}");
    assert.equal(listOf((await M({ method: "GET", path: "/catalog?limit=2" })).body).length, 2, "and paginates inside the envelope");
  });
});

test("L — leaderboard: default DESC ordering recovered + enforced, converges", async () => {
  await withOracle(SO.createLeaderboardOracle, async (base, R) => {
    const res = { ...SO.LEADERBOARD, validSample: SO.LEADERBOARD.sample };
    const o = await discoverResource(R, res, { random: 8 });
    const ds = o.behaviors.find((b) => b.type === "list-default-sort");
    assert.ok(ds && ds.field === "score" && ds.dir === "desc", "recovered default order = score desc");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    for (const s of [10, 40, 20, 5, 30]) await M({ method: "POST", path: "/leaderboard", body: { player: "p", score: s } });
    assert.deepEqual(listOf((await M({ method: "GET", path: "/leaderboard" })).body).map((r) => r.score), [40, 30, 20, 10, 5], "learned model orders DESC by score by default");
  });
});

test("L — timeline: default page size 3 recovered + enforced, converges", async () => {
  await withOracle(SO.createTimelineOracle, async (base, R) => {
    const res = { ...SO.TIMELINE, validSample: SO.TIMELINE.sample };
    const o = await discoverResource(R, res, { random: 8 });
    const dl = o.behaviors.find((b) => b.type === "pagination" && b.subtype === "default-limit");
    assert.ok(dl && dl.value === 3, "recovered default page size 3");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    for (let i = 0; i < 6; i++) await M({ method: "POST", path: "/timeline", body: { text: "t" + i } });
    assert.equal(listOf((await M({ method: "GET", path: "/timeline" })).body).length, 3, "learned model caps an unparam'd list at 3");
    assert.equal(listOf((await M({ method: "GET", path: "/timeline?limit=5" })).body).length, 5, "and an explicit ?limit overrides the default");
  });
});

test("M — directory: filter on a NON-enum field recovered + enforced, converges", async () => {
  await withOracle(SO.createDirectoryOracle, async (base, R) => {
    const res = { ...SO.DIRECTORY, validSample: SO.DIRECTORY.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "list-filter" && b.field === "team"), "recovered filter on the free-text team field");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    for (const t of ["eng", "eng", "sales", "eng", "sales"]) await M({ method: "POST", path: "/directory", body: { name: "x", team: t } });
    assert.equal(listOf((await M({ method: "GET", path: "/directory?team=eng" })).body).length, 3, "learned model filters by ?team");
  });
});

test("M — notes: substring search recovered as CONTAINS (not equals), enforced, converges", async () => {
  await withOracle(SO.createNotesOracle, async (base, R) => {
    const res = { ...SO.NOTES, validSample: SO.NOTES.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "list-search" && b.field === "title"), "recovered a substring search on title");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    for (const t of ["alpha", "beta", "alphabet", "gamma"]) await M({ method: "POST", path: "/notes", body: { title: t } });
    assert.equal(listOf((await M({ method: "GET", path: "/notes?q=alpha" })).body).length, 2, "?q=alpha matches alpha AND alphabet (contains)");
  });
});

test("positive control — memberships (string enum-conditional) still converges", async () => {
  await withOracle(SO.createMembershipsOracle, async (base, R) => {
    const res = { ...SO.MEMBERSHIPS, validSample: SO.MEMBERSHIPS.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "computed" && b.target === "badge"), "badge is enum-conditional");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    assert.equal((await M({ method: "POST", path: "/memberships", body: { name: "x", tier: "gold" } })).body.badge, "VIP");
  });
});

test("no false default-sort/limit/filter on a plain list (memberships ignores query params)", async () => {
  await withOracle(SO.createMembershipsOracle, async (base, R) => {
    const o = await discoverResource(R, { ...SO.MEMBERSHIPS, validSample: SO.MEMBERSHIPS.sample }, { random: 6 });
    assert.ok(!o.behaviors.some((b) => ["list-default-sort", "list-search"].includes(b.type) || (b.type === "pagination" && b.subtype === "default-limit")), "invents no collection rule where the server has none");
  });
});
