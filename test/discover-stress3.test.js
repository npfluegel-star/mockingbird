// STRESS3 regression — the COLLECTION dimension the engine was blind to: pagination / offset / sort /
// filter. A resource is no longer a bag of independent records; the differential DIFFS list responses and
// the miner recovers the query-param semantics. The killer test: after discovery, the LEARNED MODEL must
// paginate exactly like the target (?limit=2 → 2, not all) — the pagination FALSE-GREEN is dead.
import { test } from "node:test";
import assert from "node:assert/strict";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { discoverResource, buildLearnedModel } from "../cloner/discover.js";
import * as SO from "../cloner/lib/discover/stress-oracles.js";

async function withOracle(make, fn) { const s = make(); await new Promise((r) => s.listen(0, r)); const base = `http://localhost:${s.address().port}`; try { return await fn(base, httpResponder(base)); } finally { s.close(); } }

test("feed: pagination/offset/sort/filter recovered + enforced — the false-green is dead", async () => {
  await withOracle(SO.createFeedOracle, async (base, R) => {
    const res = { ...SO.FEED, validSample: SO.FEED.sample };
    const o = await discoverResource(R, res, { random: 8 });
    const pag = o.behaviors.filter((b) => b.type === "pagination");
    assert.ok(pag.some((b) => b.subtype === "limit"), "recovered a limit param");
    assert.ok(pag.some((b) => b.subtype === "offset"), "recovered an offset param");
    assert.ok(o.behaviors.some((b) => b.type === "list-sort"), "recovered a sort param");
    assert.ok(o.behaviors.some((b) => b.type === "list-filter"), "recovered a filter param");
    assert.equal(o.ruleResidual, 0, "the paginating model converges (no list divergence)");
    assert.deepEqual(o.contentGaps, []);

    // THE killer check: a fresh learned model must paginate like the target, not return all rows.
    const M = buildLearnedModel(res, o.behaviors, {});
    for (let i = 0; i < 5; i++) await M({ method: "POST", path: "/feed", body: { title: "x", category: i % 2 ? "sports" : "news", score: 5 - i } });
    assert.equal((await M({ method: "GET", path: "/feed" })).body.length, 5, "returns all rows without a limit");
    assert.equal((await M({ method: "GET", path: "/feed?limit=2" })).body.length, 2, "learned model honors ?limit (false-green killed)");
    assert.equal((await M({ method: "GET", path: "/feed?category=news" })).body.length, 3, "learned model honors the ?category filter");
    assert.deepEqual((await M({ method: "GET", path: "/feed?sort=score" })).body.map((r) => r.score), [1, 2, 3, 4, 5], "learned model honors ?sort ascending");
  });
});

test("profiles2: field-referencing default (displayName ← username) recovered + enforced", async () => {
  await withOracle(SO.createProfiles2Oracle, async (base, R) => {
    const res = { ...SO.PROFILES2, validSample: SO.PROFILES2.sample };
    const o = await discoverResource(R, res, { random: 8 });
    const ref = o.behaviors.find((b) => b.type === "default-ref" && b.target === "displayName");
    assert.ok(ref && ref.from === "username", "displayName defaults to username when absent");
    const M = buildLearnedModel(res, o.behaviors, {});
    const r = await M({ method: "POST", path: "/profiles2", body: { username: "zoe" } }); // displayName omitted
    assert.equal(r.body.displayName, "zoe", "learned model copies username → displayName when omitted");
    const r2 = await M({ method: "POST", path: "/profiles2", body: { username: "zoe", displayName: "Zed" } });
    assert.equal(r2.body.displayName, "Zed", "an explicit displayName is still honored");
  });
});

test("profiles2: lossy-normalization transform (phone = digitsOnly) recovered + full convergence", async () => {
  await withOracle(SO.createProfiles2Oracle, async (base, R) => {
    const res = { ...SO.PROFILES2, validSample: SO.PROFILES2.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "transform" && b.target === "phone" && b.fn === "digitsOnly"), "phone stored as digits-only");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    const r = await M({ method: "POST", path: "/profiles2", body: { username: "u", displayName: "d", phone: "(555) 867-5309" } });
    assert.equal(r.body.phone, "5558675309", "learned model strips non-digits from phone");
  });
});

test("posts: boolean enum-conditional (published = status==live) recovered + enforced, converges", async () => {
  await withOracle(SO.createPostsOracle, async (base, R) => {
    const res = { ...SO.POSTS, validSample: SO.POSTS.sample };
    const o = await discoverResource(R, res, { random: 8 });
    const pub = o.behaviors.find((b) => b.type === "computed" && b.target === "published");
    assert.ok(pub && pub.spec?.t === "enumCase" && pub.spec.on === "status", "published is enum-conditional on status");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    assert.equal((await M({ method: "POST", path: "/posts", body: { title: "x", status: "live" } })).body.published, true, "live → published true");
    assert.equal((await M({ method: "POST", path: "/posts", body: { title: "x", status: "draft" } })).body.published, false, "draft → published false");
  });
});

test("inventory: global store-cap detected (max=3), enforced, and NOT false-green", async () => {
  await withOracle(SO.createInventoryOracle, async (base, R) => {
    const res = { ...SO.INVENTORY, validSample: SO.INVENTORY.sample };
    const o = await discoverResource(R, res, { random: 6 });
    const gl = o.behaviors.find((b) => b.type === "global-limit");
    assert.ok(gl, "detected a store-level cap");
    assert.equal(gl.max, 3, "recovered the exact cap (3)");
    assert.ok(o.ruleResidual > 0, "a saturated globally-capped resource can't claim full reproduction (honest, never green)");
    const M = buildLearnedModel(res, o.behaviors, {});
    for (let i = 0; i < 3; i++) assert.equal((await M({ method: "POST", path: "/inventory", body: { name: `w${i}`, qty: i } })).status, 201);
    assert.equal((await M({ method: "POST", path: "/inventory", body: { name: "over", qty: 9 } })).status, 422, "learned model enforces the cap: the 4th create is rejected");
  });
});

test("no false pagination on a non-paginating collection (articles ignore query params)", async () => {
  await withOracle(SO.createArticlesOracle, async (base, R) => {
    const o = await discoverResource(R, { ...SO.ARTICLES, validSample: SO.ARTICLES.sample }, { random: 6 });
    assert.ok(!o.behaviors.some((b) => ["pagination", "list-sort", "list-filter"].includes(b.type)), "invents no collection rule where the server ignores query params");
  });
});
