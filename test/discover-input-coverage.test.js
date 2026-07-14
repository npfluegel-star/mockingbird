// EVAL for the probe-INPUT-coverage instrument (cloner/lib/discover/coverage.js → o.inputCoverage /
// o.coverageGaps). Proves it (1) names the untested known-risky region for behaviors that would otherwise
// silently false-green, (2) does NOT flag a region the probe battery genuinely exercises (no blanket noise),
// and (3) detects lockstep-correlated field pairs (the inverse-boolean class).
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { discoverResource } from "../cloner/discover.js";
import { probeCoverage } from "../cloner/lib/discover/coverage.js";

const J = (rs, c, b) => { rs.writeHead(c, { "Content-Type": "application/json" }); rs.end(JSON.stringify(b)); };
const RB = (q) => new Promise((r) => { let s = ""; q.on("data", (c) => (s += c)).on("end", () => { try { r(s ? JSON.parse(s) : {}); } catch { r({}); } }); });
const mk = (post) => () => { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => { const u = new URL(q.url, "http://x"); const id = u.pathname.split("/")[2]; if (q.method === "GET" && !id) return J(rs, 200, [...S.values()]); if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); } if (q.method === "POST") { const b = await RB(q); const o = { id: ++n, ...post(b) }; S.set(o.id, o); return J(rs, 201, o); } return J(rs, 405, {}); }); };
async function withServer(make, fn) { const s = make(); await new Promise((r) => s.listen(0, r)); const base = `http://localhost:${s.address().port}`; try { return await fn(base, httpResponder(base)); } finally { s.close(); } }
const T = (body) => ({ step: { method: "POST", body }, targetStatus: 201, targetRecord: body }); // minimal trace
const gapSet = (o) => new Set(o.coverageGaps.map((g) => `${g.field}:${g.region}`));

test("input-coverage — string 'empty' region flagged when never sent, cleared once sent", () => {
  const res = { path: "/s", validSample: { s: "x" }, fields: [{ name: "s", type: "string" }] };
  const noEmpty = probeCoverage([T({ s: "hello" }), T({ s: "world" }), T({ s: "abc" })], res);
  assert.ok(noEmpty.gaps.some((g) => g.field === "s" && g.region === "empty"), "empty flagged when no '' sent");
  const withEmpty = probeCoverage([T({ s: "hello" }), T({ s: "" }), T({ s: "abc" })], res);
  assert.ok(!withEmpty.gaps.some((g) => g.field === "s" && g.region === "empty"), "empty NOT flagged once '' is sent");
});

test("input-coverage — lockstep-correlated pair detected (repeating values), spurious/decorrelated pairs are not", () => {
  const res = { path: "/p", validSample: { a: 1, b: 2 }, fields: [{ name: "a", type: "number" }, { name: "b", type: "number" }] };
  // GENUINE lockstep: low-cardinality values that REPEAT and stay locked (b == 2a over {1,2}) — a real constraint.
  const lockstep = probeCoverage([T({ a: 1, b: 2 }), T({ a: 2, b: 4 }), T({ a: 1, b: 2 }), T({ a: 2, b: 4 })], res);
  assert.ok(lockstep.correlatedPairs.some((p) => p.fields.includes("a") && p.fields.includes("b")), "repeating locked pair flagged");
  // SPURIOUS: two all-DISTINCT fields are trivially bijective (each value once) — must NOT be flagged.
  const spurious = probeCoverage([T({ a: 1, b: 2 }), T({ a: 2, b: 4 }), T({ a: 3, b: 6 })], res);
  assert.ok(!spurious.correlatedPairs.length, "all-distinct pair NOT flagged (uniqueness artifact, not a dependency)");
  // DECORRELATED: a=1 maps to both {2,4} → not functional.
  const indep = probeCoverage([T({ a: 1, b: 2 }), T({ a: 1, b: 4 }), T({ a: 2, b: 2 }), T({ a: 2, b: 4 })], res);
  assert.ok(!indep.correlatedPairs.length, "decorrelated pair NOT flagged");
});

test("input-coverage — live discovery names the untested region for known false-greens (not blanket)", async () => {
  // type-coercion (string→number) is invisible to valEq's String() tolerance → the ONLY honest signal is
  // that a non-number was never sent to the number field.
  await withServer(mk((b) => ({ qty: Number(b.qty) || 0 })), async (base, R) => {
    const o = await discoverResource(R, { path: "/q", validSample: { qty: 5 }, fields: [{ name: "qty", type: "number" }] }, { random: 8 });
    const g = gapSet(o);
    assert.ok(g.has("qty:non-numeric-type"), "flags that a non-number was never sent");
    // DISCRIMINATION: sweep/precision DO exercise these → they must NOT be gaps (else it's blanket noise)
    for (const r of ["negative", "zero", "fractional", "large"]) { assert.ok(!g.has(`qty:${r}`), `${r} genuinely covered → not a gap`); assert.ok(o.inputCoverage.fields.qty.tested.includes(r), `${r} marked tested`); }
  });
  // empty-string → null: the reverted "" probe means empty is untested → named
  await withServer(mk((b) => ({ note: b.note === "" ? null : (b.note ?? null) })), async (base, R) => {
    const o = await discoverResource(R, { path: "/n", validSample: { note: "hi" }, fields: [{ name: "note", type: "string" }] }, { random: 8 });
    assert.ok(gapSet(o).has("note:empty"), "flags untested empty-string on a string field");
  });
  // boolean coercion ("yes"→true): both bool values ARE sent (post-decorrelation) so 'both-values' is NOT a
  // gap, but a non-boolean type was never sent → that's the named region.
  await withServer(mk((b) => ({ active: b.active === true })), async (base, R) => {
    const o = await discoverResource(R, { path: "/a", validSample: { active: true }, fields: [{ name: "active", type: "boolean" }] }, { random: 8 });
    const g = gapSet(o);
    assert.ok(g.has("active:non-boolean-type"), "flags untested non-boolean input");
    assert.ok(!g.has("active:both-values"), "both true/false ARE sent → not a gap");
  });
});

test("input-coverage — instrument hardening (regressions the corpus audit surfaced)", () => {
  // (1) a SERVER-SET / computed field (never in a client body) has NO input regions → no gaps for it.
  const res1 = { path: "/c", validSample: { a: 1, full: "x" }, fields: [{ name: "a", type: "number" }, { name: "full", type: "string" }] };
  const cov1 = probeCoverage([{ step: { method: "POST", body: { a: 1 } }, targetStatus: 201, targetRecord: { a: 1, full: "1!" } }, { step: { method: "POST", body: { a: 2 } }, targetStatus: 201, targetRecord: { a: 2, full: "2!" } }], res1);
  assert.equal(cov1.fields.full.clientSent, false, "server-set field marked not-client-sent");
  assert.ok(!cov1.gaps.some((g) => g.field === "full"), "no input-region gaps for a field the client never sends");
  // (2) an EMAIL/secret field is deliberately excluded from mangle/omit probes → its long/omitted gaps are
  // SYSTEMIC policy exclusions, not HIGH actionable failures.
  const res2 = { path: "/s", validSample: { email: "a@b.c" }, fields: [{ name: "email", type: "email" }] };
  const cov2 = probeCoverage([{ step: { method: "POST", body: { email: "a@b.c" } }, targetStatus: 201, targetRecord: { email: "a@b.c" } }, { step: { method: "POST", body: { email: "d@e.f" } }, targetStatus: 201, targetRecord: { email: "d@e.f" } }], res2);
  for (const g of cov2.gaps.filter((x) => ["long", "mixed-case", "omitted"].includes(x.region))) assert.equal(g.severity, "systemic", `${g.region} on an email field is a policy exclusion → systemic`);
});

test("input-coverage — taxonomy extension (method / combinatorial / array-length / date / numeric-threshold)", () => {
  // METHOD coverage: only POST exercised → PUT/PATCH/DELETE flagged; adding them clears each.
  const rM = { path: "/m", validSample: { a: "x" }, fields: [{ name: "a", type: "string" }] };
  const onlyPost = probeCoverage([T({ a: "x" }), T({ a: "y" })], rM).gaps.map((g) => g.region);
  for (const m of ["PUT-method", "PATCH-method", "DELETE-method"]) assert.ok(onlyPost.includes(m), `${m} flagged when only POST seen`);
  const withPut = probeCoverage([T({ a: "x" }), { step: { method: "PUT", body: { a: "z" } }, targetStatus: 200, targetRecord: {} }], rM).gaps.map((g) => g.region);
  assert.ok(!withPut.includes("PUT-method"), "PUT cleared once exercised");

  // COMBINATORIAL-omission: 2 optionals, each omitted ALONE → flagged; omitting BOTH together → cleared.
  const rC = { path: "/c", validSample: { phone: "5", email: "a@b" }, fields: [{ name: "phone", type: "string" }, { name: "email", type: "string" }] };
  const singles = probeCoverage([T({ phone: "5" }), T({ email: "a@b" }), T({ phone: "5", email: "a@b" })], rC).gaps;
  assert.ok(singles.some((g) => g.region === "multi-field-omission"), "single omissions only → multi-field-omission flagged");
  const both = probeCoverage([T({ phone: "5", email: "a@b" }), T({})], rC).gaps;
  assert.ok(!both.some((g) => g.region === "multi-field-omission"), "omitting both together → cleared");

  // ARRAY oversize: arrays ≤4 → flagged; a >5 array → cleared.
  const rA = { path: "/a", validSample: { tags: ["a"] }, fields: [{ name: "tags", type: "array" }] };
  assert.ok(probeCoverage([T({ tags: ["a", "b"] }), T({ tags: ["a"] })], rA).gaps.some((g) => g.region === "oversize"), "small arrays → oversize flagged");
  assert.ok(!probeCoverage([T({ tags: ["a", "b", "c", "d", "e", "f", "g"] })], rA).gaps.some((g) => g.region === "oversize"), ">5 array → cleared");

  // DATE variation: only real date-shaped values count; garbage variation does NOT clear it.
  const rD = { path: "/d", validSample: { day: "2024-01-01" }, fields: [{ name: "day", type: "string" }] };
  assert.ok(probeCoverage([T({ day: "2024-01-01" }), T({ day: "v-tok9" }), T({ day: "v-tok8" })], rD).gaps.some((g) => g.region === "date-variation"), "garbage variation does not count as date coverage");
  assert.ok(!probeCoverage([T({ day: "2024-01-01" }), T({ day: "2020-06-15" })], rD).gaps.some((g) => g.region === "date-variation"), "two real dates → cleared");

  // OMISSION-UNDER-EXTREME: optional omitted only with baseline numerics → flagged; omit with a large numeric → cleared.
  const rN = { path: "/n", validSample: { amount: 50, code: "x" }, fields: [{ name: "amount", type: "number" }, { name: "code", type: "string" }] };
  assert.ok(probeCoverage([T({ amount: 50 }), T({ amount: 60, code: "x" })], rN).gaps.some((g) => g.region === "omission-under-extreme"), "omit-code only at small amount → flagged");
  assert.ok(!probeCoverage([T({ amount: 5000 }), T({ amount: 60, code: "x" })], rN).gaps.some((g) => g.region === "omission-under-extreme"), "omit-code with a large amount → cleared");

  // all new regions are SYSTEMIC (universal blind spots) → never pollute the actionable highRiskGaps
  const all = probeCoverage([T({ amount: 50 }), T({ phone: "5" })], { path: "/x", validSample: { amount: 50, phone: "5" }, fields: [{ name: "amount", type: "number" }, { name: "phone", type: "string" }] });
  assert.ok(!all.gaps.some((g) => ["PATCH-method", "multi-field-omission", "omission-under-extreme"].includes(g.region) && g.severity === "high"), "new regions are systemic, not high");
});

test("coverage VERDICT — gates a bare 'green', separates systemic tool blind spots from actionable failures", async () => {
  // (1) a known false-green (empty→null) is rule-green but has an untested risky region → green-with-caveats,
  // and the caveat is SYSTEMIC (the "" probe genuinely isn't in the battery), NOT an actionable failure.
  await withServer(mk((b) => ({ note: b.note === "" ? null : (b.note ?? null) })), async (base, R) => {
    const o = await discoverResource(R, { path: "/n", validSample: { note: "hi" }, fields: [{ name: "note", type: "string" }] }, { random: 8 });
    assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);      // strict rule metric UNTOUCHED — still green
    assert.equal(o.coverageVerdict, "green-with-caveats", "bare green demoted by an untested risky region");
    assert.equal(o.highRiskGaps.length, 0, "the caveat is a systemic tool blind spot, not an actionable failure");
    assert.ok(o.coverageGaps.some((g) => g.region === "empty" && g.severity === "systemic"));
  });
  // (2) a genuinely-covered oracle (single enum, ≤5 members): enum-input covers out-of-enum, seeds cover all
  // members → verdict clean green. The only coverage gap is method-coverage (PATCH never probed), which is a
  // SURFACE axis — reported but NOT verdict-demoting (else clean green would be unreachable for everyone).
  await withServer(mk((b) => ({ status: ["a", "b"].includes(b.status) ? b.status : "a" })), async (base, R) => {
    const o = await discoverResource(R, { path: "/e", validSample: { status: "a" }, fields: [{ name: "status", type: "string", enum: ["a", "b"] }] }, { random: 8 });
    assert.equal(o.coverageVerdict, "green", "fully-covered oracle stays clean green (behavior axis) despite a reported method caveat");
    assert.ok(!o.coverageGaps.some((g) => g.field !== "__method__"), "no non-method coverage gaps"); // PATCH-method may be present (surface axis)
    assert.equal(o.highRiskGaps.length, 0, "no actionable failures");
  });
  // (3) an UNDER-covered enum (7 members, seeds only send 5) → a HIGH-severity, actionable coverage failure
  // (the probe normally covers all members but didn't here) — distinct from a systemic blind spot.
  await withServer(mk((b) => ({ kind: ["a", "b", "c", "d", "e", "f", "g"].includes(b.kind) ? b.kind : "a" })), async (base, R) => {
    const o = await discoverResource(R, { path: "/e7", validSample: { kind: "a" }, fields: [{ name: "kind", type: "string", enum: ["a", "b", "c", "d", "e", "f", "g"] }] }, { random: 8 });
    assert.equal(o.coverageVerdict, "green-with-caveats");
    assert.ok(o.highRiskGaps.some((g) => g.field === "kind" && g.region === "all-enum-members"), "abnormal enum under-coverage flagged HIGH");
  });
});
