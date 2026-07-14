// STRESS6 regression — the write/delete-lifecycle + response-shape dimensions batch 6 found false-green:
// SOFT delete (Q — readback probe + record persists), envelope METADATA values (S — total/page/hasMore),
// FROZEN-on-update (R — a computed not re-derived on PUT), and create-response PROJECTION (T — a subset on
// create, full on detail, distinguished from not-returned). Each must be recovered + enforced by the model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { discoverResource, buildLearnedModel } from "../cloner/discover.js";
import * as SO from "../cloner/lib/discover/stress-oracles.js";

async function withOracle(make, fn) { const s = make(); await new Promise((r) => s.listen(0, r)); const base = `http://localhost:${s.address().port}`; try { return await fn(base, httpResponder(base)); } finally { s.close(); } }
const listOf = (b) => Array.isArray(b) ? b : Array.isArray(b?.items) ? b.items : Array.isArray(b?.data) ? b.data : null;

test("Q — carts: SOFT delete recovered — record persists after DELETE, hidden from the list", async () => {
  await withOracle(SO.createCartsOracle, async (base, R) => {
    const res = { ...SO.CARTS, validSample: SO.CARTS.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "soft-delete"), "recovered soft-delete");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    const c = (await M({ method: "POST", path: "/carts", body: { name: "x" } })).body;
    await M({ method: "DELETE", path: `/carts/${c.id}` });
    assert.equal((await M({ method: "GET", path: `/carts/${c.id}` })).status, 200, "record persists after DELETE");
    assert.equal(listOf((await M({ method: "GET", path: "/carts" })).body).length, 0, "but is hidden from the list");
  });
});

test("S — results: full envelope {items,total,page,hasMore} reproduced", async () => {
  await withOracle(SO.createResultsOracle, async (base, R) => {
    const res = { ...SO.RESULTS, validSample: SO.RESULTS.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "list-envelope" && (b.meta || []).some((m) => m.kind === "hasMore")), "recovered a hasMore meta key");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    for (let i = 0; i < 4; i++) await M({ method: "POST", path: "/results", body: { name: "n" + i } });
    const full = (await M({ method: "GET", path: "/results" })).body;
    assert.deepEqual(Object.keys(full).sort(), ["hasMore", "items", "page", "total"], "reproduces the full envelope key set");
    assert.equal(full.total, 4); assert.equal(full.hasMore, false);
    const page = (await M({ method: "GET", path: "/results?limit=2" })).body;
    assert.equal(page.total, 4, "total is the full count"); assert.equal(page.hasMore, true, "hasMore flips under a limit");
  });
});

test("R — snapshots: total FROZEN on update recovered + enforced", async () => {
  await withOracle(SO.createSnapshotsOracle, async (base, R) => {
    const res = { ...SO.SNAPSHOTS, validSample: SO.SNAPSHOTS.sample };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "frozen" && b.target === "total"), "recovered total frozen-after-create");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    const c = (await M({ method: "POST", path: "/snapshots", body: { qty: 2, price: 10 } })).body;
    assert.equal(c.total, 20);
    const upd = (await M({ method: "PUT", path: `/snapshots/${c.id}`, body: { qty: 5 } })).body;
    assert.equal(upd.total, 20, "total stays frozen on update");
    assert.equal(upd.qty, 5, "the input still updates");
  });
});

test("T — receipts: create-response projection recovered (not mislabeled not-returned)", async () => {
  await withOracle(SO.createReceiptsOracle, async (base, R) => {
    const res = { ...SO.RECEIPTS, validSample: SO.RECEIPTS.sample };
    const o = await discoverResource(R, res, { random: 8 });
    const cp = o.behaviors.find((b) => b.type === "create-projection");
    assert.ok(cp && cp.hidden.includes("name") && cp.hidden.includes("amount"), "recovered create-projection (name/amount hidden on create)");
    assert.ok(!o.behaviors.some((b) => b.type === "not-returned"), "name/amount NOT mislabeled not-returned");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    const c = (await M({ method: "POST", path: "/receipts", body: { name: "n", amount: 7 } })).body;
    assert.deepEqual(Object.keys(c).sort(), ["id", "status"], "create response projects {id,status}");
    const detail = (await M({ method: "GET", path: `/receipts/${c.id}` })).body;
    assert.equal(detail.name, "n"); assert.equal(detail.amount, 7); // detail keeps everything
  });
});
