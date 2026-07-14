// ADVERSARIAL ORACLE — a deliberately hostile backend that embodies the prober's known failure modes,
// so the D2 fixes can be proven red→green. Its real behavior is KNOWN (ADV_TRUTH) so we can score the
// prober's verdicts against it. Traps: responses are ENVELOPE-WRAPPED ({data:…}); a field is honored-
// but-not-echoed; an optional field defaults absent; the real unique field isn't the obvious one;
// email is format-constrained + normalized + unique with NO length cap; DELETE is always disabled;
// PUT is FULL-REPLACE; status transitions are non-linear (archived is terminal).
import http from "node:http";

const norm = (s) => String(s).trim().toLowerCase();
const isEmail = (s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(s));
const slugify = (s) => String(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
// non-linear: new→{active,archived}, active→{archived}, archived→{} (terminal)
const NEXT = { new: ["active", "archived"], active: ["archived"], archived: [] };

function json(res, code, body) { const p = JSON.stringify(body); res.writeHead(code, { "Content-Type": "application/json" }); res.end(p); }
function envelope(record) { return { data: record }; } // TRAP C1: everything is wrapped under `data`
function readBody(req) { return new Promise((r) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => { try { r(s ? JSON.parse(s) : {}); } catch { r({}); } }); }); }

export function createAdversarialOracle() {
  const store = new Map(); let seq = 0; const emails = new Set(), skus = new Set();
  const view = (g) => { const { secret, ...rest } = g; return rest; }; // TRAP: `secret` honored but NEVER returned

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    if (!url.pathname.startsWith("/gizmos")) return json(res, 404, { error: "not found" });
    const rest = url.pathname.slice("/gizmos".length).replace(/^\//, "");
    const id = rest ? Number(rest) : null;

    if (req.method === "GET" && id == null) return json(res, 200, envelope([...store.values()].map(view)));
    if (req.method === "GET") { const g = store.get(id); return g ? json(res, 200, envelope(view(g))) : json(res, 404, { error: "not found" }); }

    if (req.method === "POST") {
      const b = await readBody(req);
      if (!b.name) return json(res, 422, { errors: { name: "required" } });
      if (!b.email || !isEmail(b.email)) return json(res, 422, { errors: { email: "a valid email is required" } }); // TRAP: format-constrained (NO length cap)
      if (!b.sku) return json(res, 422, { errors: { sku: "required" } });
      if (b.qty == null || Number(b.qty) < 1 || Number(b.qty) > 100) return json(res, 422, { errors: { qty: "must be 1..100" } }); // real numeric cap
      const email = norm(b.email); // TRAP: normalized
      if (emails.has(email)) return json(res, 409, { error: "email taken" }); // email unique
      if (skus.has(b.sku)) return json(res, 409, { error: "sku taken" }); // TRAP: sku is the real unique key (not name)
      const g = {
        id: ++seq, // server-set
        name: String(b.name),
        email,
        sku: String(b.sku),
        secret: b.secret == null ? null : String(b.secret), // honored (stored) but write-only
        qty: Number(b.qty),
        status: "new", // forced initial (client status ignored on create)
        slug: slugify(b.name), // server-generated
        note: b.note == null ? null : String(b.note), // optional plain field, RETURNED
      };
      store.set(g.id, g); emails.add(email); skus.add(g.sku);
      return json(res, 201, envelope(view(g)));
    }

    const g = id != null ? store.get(id) : null;
    if (!g) return json(res, 404, { error: "not found" });

    if (req.method === "PUT") {
      const b = await readBody(req);
      // TRAP C3: FULL-REPLACE — required fields must all be present or 400
      if (!b.name || !b.email || !b.sku || b.qty == null) return json(res, 400, { error: "full replace requires name,email,sku,qty" });
      if (b.status != null && b.status !== g.status && !(NEXT[g.status] || []).includes(b.status)) return json(res, 422, { error: `illegal transition ${g.status} → ${b.status}` });
      if (b.status != null) g.status = b.status;
      g.name = String(b.name); g.qty = Number(b.qty); g.slug = slugify(b.name);
      if (b.note != null) g.note = String(b.note);
      return json(res, 200, envelope(view(g)));
    }
    if (req.method === "DELETE") return json(res, 403, { error: "delete is disabled" }); // TRAP D1: ALWAYS blocked (not a state guard)
    return json(res, 405, { error: "method not allowed" });
  });
  return server;
}

// KNOWN ground truth (typed) — what the oracle ACTUALLY does. Scoring compares prober verdicts to this.
export const ADV_CONTRACT = { name: "gizmos", path: "/gizmos", fields: [
  { name: "name", type: "string", required: true }, { name: "email", type: "email", required: true },
  { name: "sku", type: "string", required: true }, { name: "secret", type: "string" },
  { name: "qty", type: "number", required: true }, { name: "status", type: "string", enum: ["new", "active", "archived"] },
  { name: "slug", type: "string" }, { name: "note", type: "string" },
] };
export const ADV_SAMPLE = { name: "Gizmo", email: "buyer@example.com", sku: "SKU-1", secret: "s3cr3t", qty: 5, note: "hi" };
// each: does the behavior REALLY hold on this oracle? (for asserting correct verdicts)
export const ADV_TRUTH = {
  "ignored-input/id": true, "ignored-input/slug": true, "ignored-input/status": true,
  "ignored-input/secret": false,      // secret IS honored (stored), just not echoed → NOT ignored-input
  "not-returned/secret": true,        // honored + never returned
  "not-returned/note": false,         // note IS returned
  "transform/email": true, "transform/slug": true,
  "uniqueness/email": true, "uniqueness/sku": true,
  "uniqueness/name": false,           // name is NOT unique (sku is) — the U1 trap
  "rejected-value/qty": true,         // real 1..100 cap
  "rejected-value/email": false,      // no length cap — huge string only fails FORMAT (RV-fmt trap)
  "illegal-transition/status": true,  // archived is terminal
  "delete-guard/status": false,       // DELETE always 403 = disabled, not a state guard (D1 trap)
};
