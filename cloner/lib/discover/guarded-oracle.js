// A lifecycle oracle with a HIDDEN GUARD: paid→shipped is legal ONLY when quantity >= 5. The visible
// `status` state machine looks deterministic, but legality actually depends on data the enum doesn't
// show — so the same (visible-state, input) accepts or rejects depending on the record. Used to TDD the
// conformance check's hidden-state / data-guard detection (#2).
import http from "node:http";
const NEXT = { draft: ["paid"], paid: ["shipped"], shipped: [] };
function json(res, code, body) { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); }
function readBody(req) { return new Promise((r) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => { try { r(s ? JSON.parse(s) : {}); } catch { r({}); } }); }); }

export function createGuardedOracle() {
  const S = new Map(); let seq = 0;
  return http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x"); if (!u.pathname.startsWith("/tickets")) return json(res, 404, { error: "not found" });
    const id = u.pathname.slice("/tickets".length).replace(/^\//, "");
    if (req.method === "GET" && !id) return json(res, 200, [...S.values()]);
    if (req.method === "GET") { const o = S.get(Number(id)); return o ? json(res, 200, o) : json(res, 404, { error: "not found" }); }
    if (req.method === "POST") { const b = await readBody(req); const o = { id: ++seq, quantity: Number(b.quantity) || 1, status: "draft" }; S.set(o.id, o); return json(res, 201, o); }
    const o = S.get(Number(id)); if (!o) return json(res, 404, { error: "not found" });
    if (req.method === "PUT") {
      const b = await readBody(req);
      if (b.status != null && b.status !== o.status) {
        if (!(NEXT[o.status] || []).includes(b.status)) return json(res, 422, { error: `illegal transition ${o.status} → ${b.status}` });
        if (o.status === "paid" && b.status === "shipped" && o.quantity < 5) return json(res, 422, { error: "cannot ship fewer than 5 units" }); // HIDDEN data guard
        o.status = b.status;
      }
      if (b.quantity != null) o.quantity = Number(b.quantity);
      return json(res, 200, o);
    }
    return json(res, 405, { error: "method not allowed" });
  });
}
export const GUARDED_CONTRACT = { name: "tickets", path: "/tickets", fields: [
  { name: "quantity", type: "number" }, { name: "status", type: "string", enum: ["draft", "paid", "shipped"] },
] };
export const GUARDED_SAMPLE = { quantity: 3 };
