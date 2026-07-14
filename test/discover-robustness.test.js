// ROBUSTNESS regressions — discovery must not CRASH on adversarial-but-legal target responses. Batch 13's
// ratio-split surfaced that verifyFormula passed a null record (from a 2xx with a null/unparseable body) to
// evalSpec → an uncaught throw that aborted the ENTIRE discovery run. These oracles force that path.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { discoverResource } from "../cloner/discover.js";

const J = (rs, c, b) => { rs.writeHead(c, { "Content-Type": "application/json" }); rs.end(b === undefined ? "" : JSON.stringify(b)); };
const RB = (q) => new Promise((r) => { let s = ""; q.on("data", (c) => (s += c)).on("end", () => { try { r(s ? JSON.parse(s) : {}); } catch { r({}); } }); });
const num = (x, d = 0) => { const n = Number(x); return Number.isFinite(n) ? n : d; };
async function withServer(mk, fn) { const s = mk(); await new Promise((r) => s.listen(0, r)); try { return await fn(httpResponder(`http://localhost:${s.address().port}`)); } finally { s.close(); } }

test("discovery survives a 2xx NULL body during formula verification (no evalSpec crash)", async () => {
  // total=a+bb is mined from normal creates; but the target returns a 2xx with a null body when a===8 — one of
  // verifyFormula's fixed trial values — so verifyFormula gets rec=null. Pre-fix that threw in evalSpec.
  const mk = () => { const S = new Map(); let n = 0; return http.createServer(async (q, rs) => {
    const id = q.url.split("/")[2];
    if (q.method === "GET" && !id) return J(rs, 200, [...S.values()]);
    if (q.method === "GET") { const o = S.get(+id); return o ? J(rs, 200, o) : J(rs, 404, {}); }
    if (q.method === "POST") { const b = await RB(q); if (num(b.a) === 8) return J(rs, 200, null); const a = num(b.a), bb = num(b.bb); const o = { id: ++n, a, bb, total: a + bb }; S.set(o.id, o); return J(rs, 201, o); }
    return J(rs, 405, {});
  }); };
  const res = { path: "/rt", validSample: { a: 1, bb: 3 }, fields: [{ name: "a", type: "number" }, { name: "bb", type: "number" }, { name: "total", type: "number" }] };
  const o = await withServer(mk, (R) => discoverResource(R, res, { random: 8 })); // must not throw
  assert.ok(Array.isArray(o.behaviors), "discovery completed and returned a result");
  assert.ok(o.behaviors.some((b) => b.type === "computed" && b.target === "total"), "total=a+bb still recovered despite the null-body trial");
});
