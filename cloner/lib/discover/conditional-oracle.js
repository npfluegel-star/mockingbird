// An oracle with a CROSS-FIELD conditional rule: `reason` is required ONLY when status=archived. A
// single-field prober can't see this (each field looks optional in isolation) — it needs COMBINATORIAL
// coverage (vary one field's value while omitting another). Used to TDD coverage-widening (#1).
import http from "node:http";
function json(res, code, body) { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); }
function readBody(req) { return new Promise((r) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => { try { r(s ? JSON.parse(s) : {}); } catch { r({}); } }); }); }

export function createConditionalOracle() {
  const S = new Map(); let seq = 0;
  return http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x"); if (!u.pathname.startsWith("/issues")) return json(res, 404, { error: "not found" });
    const id = u.pathname.slice("/issues".length).replace(/^\//, "");
    if (req.method === "GET" && !id) return json(res, 200, [...S.values()]);
    if (req.method === "GET") { const o = S.get(Number(id)); return o ? json(res, 200, o) : json(res, 404, { error: "not found" }); }
    if (req.method === "POST") {
      const b = await readBody(req);
      if (!b.title) return json(res, 422, { errors: { title: "required" } });
      const status = b.status || "open";
      if (status === "archived" && (b.reason == null || b.reason === "")) return json(res, 422, { errors: { reason: "reason is required when archiving" } }); // HIDDEN conditional
      const o = { id: ++seq, title: String(b.title), status, reason: b.reason == null ? null : String(b.reason) };
      S.set(o.id, o); return json(res, 201, o);
    }
    return json(res, 405, { error: "method not allowed" });
  });
}
export const CONDITIONAL_CONTRACT = { name: "issues", path: "/issues", fields: [
  { name: "title", type: "string", required: true }, { name: "status", type: "string", enum: ["open", "archived"] }, { name: "reason", type: "string" },
] };
export const CONDITIONAL_SAMPLE = { title: "T", reason: "because" };
