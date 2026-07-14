// STRESS11 regression — the batch-10 "harder" recoveries: filter OPERATORS (gt/lt/ne/prefix/case-insensitive/
// boolean), sort DESC via order-param + MULTI-field sort, trim/collapse/capitalize normalizations, and
// array-sum/array-length computeds. Self-contained inline oracles (this batch adds many, kept out of the
// shared fixtures). Each: discover → the model reproduces the behavior.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { discoverResource, buildLearnedModel } from "../cloner/discover.js";

const J = (rs, c, b) => { rs.writeHead(c, { "Content-Type": "application/json" }); rs.end(JSON.stringify(b)); };
const RB = (q) => new Promise((r) => { let s = ""; q.on("data", (c) => (s += c)).on("end", () => { try { r(s ? JSON.parse(s) : {}); } catch { r({}); } }); });
const arr = (b) => Array.isArray(b) ? b : Array.isArray(b?.items) ? b.items : null;
const oracle = (prefix, opts) => { const S = new Map(); const st = { n: 0 }; return http.createServer(async (q, rs) => {
  const u = new URL(q.url, "http://x"); if (!u.pathname.startsWith(prefix)) return J(rs, 404, { error: "nf" });
  const id = u.pathname.slice(prefix.length).replace(/^\//, "");
  if (q.method === "GET" && !id) return J(rs, 200, opts.list ? opts.list([...S.values()], u) : [...S.values()]);
  if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
  if (q.method === "POST") { const b = await RB(q); const r = opts.post(b); if (r && r.err) return J(rs, r.code || 422, { errors: r.err }); const o = { id: ++st.n, ...r }; S.set(o.id, o); return J(rs, 201, o); }
  return J(rs, 405, {}); }); };
async function withServer(mk, fn) { const s = mk(); await new Promise((r) => s.listen(0, r)); const base = `http://localhost:${s.address().port}`; try { return await fn(base, httpResponder(base)); } finally { s.close(); } }
const num = (x) => Number(x) || 0;

test("filter operators — gt / prefix / case-insensitive / boolean all recovered + enforced", async () => {
  const mk = () => oracle("/fops", { post: (b) => ({ name: String(b.name || "x"), price: num(b.price), active: b.active === true }), list: (l, u) => { let x = [...l]; const g = u.searchParams.get("price_gt"); if (g != null) x = x.filter((r) => r.price > Number(g)); const pre = u.searchParams.get("name_prefix"); if (pre != null) x = x.filter((r) => r.name.startsWith(pre)); const ac = u.searchParams.get("active"); if (ac != null) x = x.filter((r) => String(r.active) === ac); const nm = u.searchParams.get("name"); if (nm != null) x = x.filter((r) => r.name.toLowerCase() === nm.toLowerCase()); return x; } });
  const res = { path: "/fops", validSample: { name: "x", price: 20, active: false }, fields: [{ name: "name", type: "string" }, { name: "price", type: "number" }, { name: "active", type: "boolean" }] };
  await withServer(mk, async (base, R) => {
    const o = await discoverResource(R, res, { random: 8 });
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const ops = o.behaviors.filter((b) => b.type === "list-filter").map((b) => `${b.field}:${b.op || "eq"}`);
    assert.ok(ops.includes("price:gt"), `gt (${ops})`); assert.ok(ops.includes("name:prefix"), `prefix (${ops})`); assert.ok(ops.some((x) => x === "active:eq"), `boolean (${ops})`);
    const M = buildLearnedModel(res, o.behaviors, {});
    for (const [nm, pr, ac] of [["alice", 10, true], ["alan", 60, false], ["bob", 90, true]]) await M({ method: "POST", path: "/fops", body: { name: nm, price: pr, active: ac } });
    assert.equal(arr((await M({ method: "GET", path: "/fops?price_gt=25" })).body).length, 2, "price_gt");
    assert.equal(arr((await M({ method: "GET", path: "/fops?name_prefix=al" })).body).length, 2, "prefix");
    assert.equal(arr((await M({ method: "GET", path: "/fops?active=true" })).body).length, 2, "boolean");
    assert.equal(arr((await M({ method: "GET", path: "/fops?name=ALICE" })).body).length, 1, "case-insensitive");
  });
});

test("sort — DESC via order param + MULTI-field sort recovered + enforced", async () => {
  const mk = () => oracle("/srt", { post: (b) => ({ a: num(b.a), bb: num(b.bb) }), list: (l, u) => { let x = [...l]; const s = u.searchParams.get("sort"); if (s) { const fs = s.split(","); x.sort((p, q2) => { for (const f of fs) { if (p[f] !== q2[f]) return p[f] - q2[f]; } return 0; }); if (u.searchParams.get("order") === "desc") x.reverse(); } return x; } });
  const res = { path: "/srt", validSample: { a: 1, bb: 2 }, fields: [{ name: "a", type: "number" }, { name: "bb", type: "number" }] };
  await withServer(mk, async (base, R) => {
    const o = await discoverResource(R, res, { random: 8 });
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    for (const [a, bb] of [[1, 3], [1, 1], [2, 0]]) await M({ method: "POST", path: "/srt", body: { a, bb } });
    assert.deepEqual(arr((await M({ method: "GET", path: "/srt?sort=a&order=desc" })).body).map((r) => r.a), [2, 1, 1], "desc via order");
    assert.deepEqual(arr((await M({ method: "GET", path: "/srt?sort=a,bb" })).body).map((r) => `${r.a}:${r.bb}`), ["1:1", "1:3", "2:0"], "multi-field");
  });
});

test("normalization — trim / collapse-whitespace / capitalize recovered + enforced", async () => {
  const mk = () => oracle("/nrm", { post: (b) => ({ trimmed: String(b.trimmed ?? "").trim(), collapsed: String(b.collapsed ?? "").replace(/\s+/g, " "), cap: (String(b.cap ?? "x").charAt(0).toUpperCase() + String(b.cap ?? "x").slice(1)) }) });
  const res = { path: "/nrm", validSample: { trimmed: "a", collapsed: "a", cap: "a" }, fields: [{ name: "trimmed", type: "string" }, { name: "collapsed", type: "string" }, { name: "cap", type: "string" }] };
  await withServer(mk, async (base, R) => {
    const o = await discoverResource(R, res, { random: 8 });
    const t = o.behaviors.filter((b) => b.type === "transform").map((b) => `${b.target}:${b.fn}`);
    assert.ok(t.includes("trimmed:trim"), `trim (${t})`); assert.ok(t.includes("collapsed:collapseWs"), `collapse (${t})`); assert.ok(t.includes("cap:capitalize"), `capitalize (${t})`);
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    const r = (await M({ method: "POST", path: "/nrm", body: { trimmed: "  hi  ", collapsed: "a   b", cap: "bob" } })).body;
    assert.equal(r.trimmed, "hi"); assert.equal(r.collapsed, "a b"); assert.equal(r.cap, "Bob");
  });
});

test("enum-input — normalize / coerce / reject all recovered, none pollute the enum field", async () => {
  // normalize: uppercase enum stored lowercased
  await withServer(() => oracle("/enorm", { post: (b) => { const s = String(b.status || "active").toLowerCase(); return ["active", "inactive"].includes(s) ? { status: s } : { status: "active" }; } }), async (base, R) => {
    const res = { path: "/enorm", validSample: { status: "active" }, fields: [{ name: "status", type: "string", enum: ["active", "inactive"] }] };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "transform" && b.target === "status" && b.fn === "lower"), "case-normalize recovered");
    const M = buildLearnedModel(res, o.behaviors, {});
    assert.equal((await M({ method: "POST", path: "/enorm", body: { status: "ACTIVE" } })).body.status, "active");
  });
  // coerce: invalid enum → default (force-default oracle must NOT regress — its enum field stays clean)
  await withServer(() => oracle("/ecoerce", { post: (b) => { const t = ["gold", "silver", "bronze"].includes(b.tier) ? b.tier : "bronze"; return { tier: t, badge: { gold: "VIP", silver: "Plus", bronze: "Basic" }[t] }; } }), async (base, R) => {
    const res = { path: "/ecoerce", validSample: { tier: "gold" }, fields: [{ name: "tier", type: "string", enum: ["gold", "silver", "bronze"] }, { name: "badge", type: "string" }] };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "enum-coerce" && b.target === "tier"), "invalid→default coerce recovered");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, [], "enum field NOT polluted by the probe");
    const M = buildLearnedModel(res, o.behaviors, {});
    assert.equal((await M({ method: "POST", path: "/ecoerce", body: { tier: "GOLD" } })).body.tier, "bronze", "invalid coerced to default");
  });
  // reject: invalid enum → 422
  await withServer(() => oracle("/erej", { post: (b) => (b.status && !["a", "b"].includes(b.status)) ? { err: { status: "bad" }, code: 422 } : { status: b.status || "a" } }), async (base, R) => {
    const res = { path: "/erej", validSample: { status: "a" }, fields: [{ name: "status", type: "string", enum: ["a", "b"] }] };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "rejected-value" && b.target === "status" && b.kind === "enum"), "invalid enum rejection recovered");
    const M = buildLearnedModel(res, o.behaviors, {});
    assert.equal((await M({ method: "POST", path: "/erej", body: { status: "Z" } })).status, 422);
  });
});

test("cursor pagination — keyset ?cursor=id (hard page size) recovered + enforced", async () => {
  const mk = () => oracle("/cur", { post: (b) => ({ t: String(b.t || "t") }), list: (l, u) => { const c = u.searchParams.get("cursor"); let x = [...l]; if (c != null) x = x.filter((r) => r.id > Number(c)); return x.slice(0, 2); } });
  const res = { path: "/cur", validSample: { t: "t" }, fields: [{ name: "t", type: "string" }] };
  await withServer(mk, async (base, R) => {
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "pagination" && b.subtype === "cursor"), "cursor recovered");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    for (let i = 0; i < 5; i++) await M({ method: "POST", path: "/cur", body: { t: "t" } });
    const p1 = arr((await M({ method: "GET", path: "/cur" })).body);
    const p2 = arr((await M({ method: "GET", path: `/cur?cursor=${p1[1].id}` })).body);
    assert.equal(p1.length, 2, "page 1 = 2"); assert.equal(p2.length, 2, "page 2 = 2");
    assert.ok(p2[0].id > p1[1].id, "page 2 advances past page 1");
  });
});

test("case-insensitive uniqueness — recovered + enforced, and a case-SENSITIVE field is NOT flagged ci", async () => {
  // ci-unique: email folded to lowercase before the uniqueness check (Bob@x == bob@x)
  const mkCi = () => { const seen = new Set(); return oracle("/ciu", { post: (b) => { const e = String(b.email ?? "x@y").toLowerCase(); if (seen.has(e)) return { err: { email: "taken" }, code: 409 }; seen.add(e); return { email: b.email ?? "x@y" }; } }); };
  await withServer(mkCi, async (base, R) => {
    const res = { path: "/ciu", validSample: { email: "a@b.com" }, fields: [{ name: "email", type: "string" }] };
    const o = await discoverResource(R, res, { random: 8 });
    const u = o.behaviors.find((b) => b.type === "uniqueness" && b.target === "email");
    assert.ok(u, "email uniqueness recovered"); assert.equal(u.ci, true, "flagged case-insensitive");
    const M = buildLearnedModel(res, o.behaviors, {});
    assert.equal((await M({ method: "POST", path: "/ciu", body: { email: "Bob@x.com" } })).status, 201);
    assert.equal((await M({ method: "POST", path: "/ciu", body: { email: "bob@x.com" } })).status, 409, "case-variant duplicate rejected");
  });
  // case-SENSITIVE unique: exact match only → must NOT be flagged ci (no false positive)
  const mkCs = () => { const seen = new Set(); return oracle("/csu", { post: (b) => { const e = String(b.email ?? "x@y"); if (seen.has(e)) return { err: { email: "taken" }, code: 409 }; seen.add(e); return { email: b.email ?? "x@y" }; } }); };
  await withServer(mkCs, async (base, R) => {
    const res = { path: "/csu", validSample: { email: "a@b.com" }, fields: [{ name: "email", type: "string" }] };
    const o = await discoverResource(R, res, { random: 8 });
    const u = o.behaviors.find((b) => b.type === "uniqueness" && b.target === "email");
    assert.ok(u, "email uniqueness recovered"); assert.ok(!u.ci, "case-sensitive field NOT flagged ci");
    const M = buildLearnedModel(res, o.behaviors, {});
    assert.equal((await M({ method: "POST", path: "/csu", body: { email: "Bob@x.com" } })).status, 201);
    assert.equal((await M({ method: "POST", path: "/csu", body: { email: "bob@x.com" } })).status, 201, "different case allowed");
    assert.equal((await M({ method: "POST", path: "/csu", body: { email: "Bob@x.com" } })).status, 409, "exact duplicate rejected");
  });
});

test("array-dedup — deduped-on-write recovered + enforced, and a pass-through array is NOT flagged dedup", async () => {
  const mkDedup = () => oracle("/dd", { post: (b) => ({ tags: Array.isArray(b.tags) ? [...new Set(b.tags)] : [] }) });
  await withServer(mkDedup, async (base, R) => {
    const res = { path: "/dd", validSample: { tags: ["a", "b"] }, fields: [{ name: "tags", type: "array" }] };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(o.behaviors.some((b) => b.type === "array-dedup" && b.target === "tags"), "dedup recovered");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    const r = (await M({ method: "POST", path: "/dd", body: { tags: ["x", "x", "y", "y", "z"] } })).body;
    assert.deepEqual(r.tags, ["x", "y", "z"], "duplicates dropped");
  });
  // pass-through array (keeps dups) → must NOT be flagged dedup
  const mkKeep = () => oracle("/kp", { post: (b) => ({ tags: Array.isArray(b.tags) ? b.tags : [] }) });
  await withServer(mkKeep, async (base, R) => {
    const res = { path: "/kp", validSample: { tags: ["a", "b"] }, fields: [{ name: "tags", type: "array" }] };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(!o.behaviors.some((b) => b.type === "array-dedup"), "pass-through NOT flagged dedup");
    const M = buildLearnedModel(res, o.behaviors, {});
    const r = (await M({ method: "POST", path: "/kp", body: { tags: ["x", "x", "y"] } })).body;
    assert.deepEqual(r.tags, ["x", "x", "y"], "duplicates preserved");
  });
});

test("conditional-immutable — title frozen once status=published (mutable in draft); fully-mutable NOT flagged", async () => {
  // a PUT-capable server (the shared `oracle` helper is POST-only)
  const putServer = (prefix, post, put) => () => { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
    const id = q.url.slice(prefix.length).replace(/^\//, "").split("?")[0];
    if (q.method === "GET" && !id) return J(rs, 200, [...S.values()]);
    if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
    if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, ...post(b) }; S.set(o.id, o); return J(rs, 201, o); }
    if (q.method === "PUT") { const o = S.get(+id); if (!o) return J(rs, 404, {}); const b = await RB(q); put(o, b); return J(rs, 200, o); }
    return J(rs, 405, {}); }); };
  const mkFreeze = putServer("/frz", (b) => ({ title: String(b.title || "t"), status: "draft" }), (o, b) => { if (b.status != null) o.status = String(b.status); if (b.title != null && o.status !== "published") o.title = String(b.title); });
  await withServer(mkFreeze, async (base, R) => {
    const res = { path: "/frz", validSample: { title: "t" }, fields: [{ name: "title", type: "string" }, { name: "status", type: "string", enum: ["draft", "published"] }] };
    const o = await discoverResource(R, res, { random: 8 });
    const cf = o.behaviors.find((b) => b.type === "conditional-immutable" && b.target === "title");
    assert.ok(cf, "conditional-immutable/title recovered"); assert.equal(cf.whenField, "status"); assert.equal(cf.whenValue, "published");
    const M = buildLearnedModel(res, o.behaviors, {});
    const c = (await M({ method: "POST", path: "/frz", body: { title: "orig" } })).body;
    await M({ method: "PUT", path: `/frz/${c.id}`, body: { title: "early" } }); // draft → mutable
    assert.equal((await M({ method: "GET", path: `/frz/${c.id}` })).body.title, "early", "mutable while draft");
    await M({ method: "PUT", path: `/frz/${c.id}`, body: { status: "published" } });
    await M({ method: "PUT", path: `/frz/${c.id}`, body: { title: "hacked" } }); // published → frozen
    assert.equal((await M({ method: "GET", path: `/frz/${c.id}` })).body.title, "early", "frozen once published");
  });
  // a fully-mutable field (mutable in EVERY state) must NOT be flagged conditional-immutable
  const mkOpen = putServer("/opn", (b) => ({ label: String(b.label || "x"), status: "draft" }), (o, b) => { if (b.status != null) o.status = String(b.status); if (b.label != null) o.label = String(b.label); });
  await withServer(mkOpen, async (base, R) => {
    const res = { path: "/opn", validSample: { label: "x" }, fields: [{ name: "label", type: "string" }, { name: "status", type: "string", enum: ["draft", "published"] }] };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(!o.behaviors.some((b) => b.type === "conditional-immutable"), "fully-mutable field NOT flagged conditional-immutable");
  });
});

test("at-least-one-of — (phone OR email) recovered + enforced; independent optionals NOT flagged", async () => {
  // group where ≥1 must be present
  const mkAny = () => oracle("/aoo", { post: (b) => (!b.phone && !b.email) ? { err: { _: "phone or email required" }, code: 422 } : { phone: b.phone || null, email: b.email || null } });
  await withServer(mkAny, async (base, R) => {
    const res = { path: "/aoo", validSample: { phone: "555", email: "a@b.c" }, fields: [{ name: "phone", type: "string" }, { name: "email", type: "string" }] };
    const o = await discoverResource(R, res, { random: 8 });
    const g = o.behaviors.find((b) => b.type === "at-least-one-of");
    assert.ok(g, "at-least-one-of recovered"); assert.deepEqual(g.fields.slice().sort(), ["email", "phone"]);
    const M = buildLearnedModel(res, o.behaviors, {});
    assert.equal((await M({ method: "POST", path: "/aoo", body: {} })).status, 422, "neither → 422");
    assert.equal((await M({ method: "POST", path: "/aoo", body: { phone: "5" } })).status, 201, "phone alone → 201");
    assert.equal((await M({ method: "POST", path: "/aoo", body: { email: "e@e.e" } })).status, 201, "email alone → 201");
  });
  // two INDEPENDENTLY-optional fields (both freely omittable) must NOT be mis-flagged
  const mkInd = () => oracle("/ind", { post: (b) => ({ a: b.a || null, bb: b.bb || null }) });
  await withServer(mkInd, async (base, R) => {
    const res = { path: "/ind", validSample: { a: "x", bb: "y" }, fields: [{ name: "a", type: "string" }, { name: "bb", type: "string" }] };
    const o = await discoverResource(R, res, { random: 8 });
    assert.ok(!o.behaviors.some((b) => b.type === "at-least-one-of"), "independent optionals NOT flagged at-least-one-of");
    const M = buildLearnedModel(res, o.behaviors, {});
    assert.equal((await M({ method: "POST", path: "/ind", body: {} })).status, 201, "empty body still accepted");
  });
});

test("array computeds — sum(items) and count(items) recovered + enforced", async () => {
  const mk = () => oracle("/agg", { post: (b) => { const nums = Array.isArray(b.nums) ? b.nums.map(Number) : []; return { nums, total: nums.reduce((a, x) => a + x, 0), count: nums.length }; } });
  const res = { path: "/agg", validSample: { nums: [1, 2] }, fields: [{ name: "nums", type: "array" }, { name: "total", type: "number" }, { name: "count", type: "number" }] };
  await withServer(mk, async (base, R) => {
    const o = await discoverResource(R, res, { random: 8 });
    assert.equal(o.behaviors.find((b) => b.target === "total")?.spec?.t, "arraysum", "total=sum(nums)");
    assert.equal(o.behaviors.find((b) => b.target === "count")?.spec?.t, "arraylen", "count=len(nums)");
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
    const M = buildLearnedModel(res, o.behaviors, {});
    const r = (await M({ method: "POST", path: "/agg", body: { nums: [3, 4, 5] } })).body;
    assert.equal(r.total, 12); assert.equal(r.count, 3);
  });
});
