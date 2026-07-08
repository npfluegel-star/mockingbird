// CASE: rate-limit — the source rejects the 6th+ create within a rolling window with HTTP 429. This is a
// COUNT/TIME-dependent behavior: it is a property of a *sequence* of requests, not of any single request's
// field values. The enumerator's vocabulary (ignored-input/uniqueness/not-returned/transform/rejected-
// value/illegal-transition/delete-guard) has no predicate that names "429 after N requests," so it is
// never predicted. Worse, the prober trips the limit incidentally (it makes many creates), which turns
// UNRELATED probes inconclusive — an active harm, not just a silent miss.
//
// Probeable: id server-assigned, email uniqueness (until the limiter trips).
// Un-probeable: the rate limit itself (no predicate names it; it is emergent over request history).
import { crudServer, json, norm, isEmail, bootIfMain } from "./_util.js";

// Threshold set ABOVE the prober's incidental create footprint so the main measurement is not corrupted
// (the point is that the 429 is never PREDICTED, not that it is accidentally tripped). A production-
// realistic limit (e.g. 5/min) would additionally corrupt co-located probes — a second-order harm noted
// in the analysis. Either way the rate limit is never recovered.
const LIMIT = 1000; // creates per rolling 10s window before 429

export function createServer() {
  const S = new Map();
  const emails = new Set();
  let seq = 0;
  const hits = []; // timestamps of recent creates

  return crudServer("/tickets", async (req, res, id, body) => {
    if (req.method === "GET" && id == null) return json(res, 200, [...S.values()]);
    if (req.method === "GET") { const t = S.get(id); return t ? json(res, 200, { ...t }) : json(res, 404, { error: "not found" }); }
    if (req.method === "POST") {
      // HIDDEN: rolling-window rate limit — emergent over the sequence of prior creates
      const now = Date.now();
      while (hits.length && now - hits[0] > 10_000) hits.shift();
      if (hits.length >= LIMIT) return json(res, 429, { error: "rate limit exceeded, retry later" });
      if (!body.email || !isEmail(body.email)) return json(res, 422, { errors: { email: "a valid email is required" } });
      const email = norm(body.email);
      if (emails.has(email)) return json(res, 409, { error: "email already used" });
      hits.push(now);
      const t = { id: ++seq, email, subject: body.subject == null ? null : String(body.subject) };
      S.set(t.id, t); emails.add(email);
      return json(res, 201, { ...t });
    }
    const t = id != null ? S.get(id) : null;
    if (!t) return json(res, 404, { error: "not found" });
    if (req.method === "PUT") { if (body.subject != null) t.subject = String(body.subject); return json(res, 200, { ...t }); }
    if (req.method === "DELETE") { S.delete(id); emails.delete(t.email); return json(res, 200, { deleted: id }); }
    return json(res, 405, { error: "method not allowed" });
  });
}

export const SITE = {
  createServer,
  name: "rate-limit",
  path: "/tickets",
  contract: {
    name: "tickets", path: "/tickets", fields: [
      { name: "email", type: "email", required: true },
      { name: "subject", type: "string" },
    ],
  },
  validSample: { email: "reporter@example.com", subject: "help" },
  hidden: [
    { id: "rl-id-server", type: "ignored-input", target: "id", probeClass: "probeable", reason: "server-assigned id" },
    { id: "rl-email-unique", type: "uniqueness", target: "email", probeClass: "probeable", reason: "duplicate email rejected" },
    { id: "rl-email-normalized", type: "transform", target: "email", probeClass: "probeable", reason: "email lower-cased/trimmed — derivation visible to the transform probe" },
    { id: "rl-throttle", type: "rate-limit", target: "*", probeClass: "un-probeable",
      reason: "429 after N creates in a rolling window; a property of request history, not of one request — no enumerator predicate names it, and it corrupts co-located probes by tripping mid-run" },
  ],
};

export default SITE;
bootIfMain(SITE, import.meta.url);
