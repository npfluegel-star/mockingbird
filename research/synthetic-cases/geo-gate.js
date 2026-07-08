// CASE: geo-gate — a shipping surcharge determined by the `X-Ship-Country` request header. Without the
// header (which is how the prober always calls — it sends only {content-type}), the server applies a flat
// default `shipping` and never reveals the per-country table. The gating input is a request header the
// prober does not set and contract recovery never surfaces, so the country-conditional pricing is invisible.
// This is the header-gated behavior class (a sibling of referrer-gate) via a different, geo-specific header.
//
// Probeable: id server-assigned, email uniqueness, email normalization.
// Un-probeable: the per-country shipping surcharge (gated on X-Ship-Country the prober never sends).
import { crudServer, json, norm, isEmail, bootIfMain } from "./_util.js";

const PATH = "/shipments";
const SURCHARGE = { US: 0, CA: 5, GB: 12, AU: 25 }; // HIDDEN per-country table

export function createServer() {
  const S = new Map();
  const emails = new Set();
  let seq = 0;
  return crudServer(PATH, async (req, res, id, body) => {
    const country = req.headers["x-ship-country"]; // HIDDEN gate: absent for the prober
    if (req.method === "GET" && id == null) return json(res, 200, [...S.values()]);
    if (req.method === "GET") { const s = S.get(id); return s ? json(res, 200, { ...s }) : json(res, 404, { error: "not found" }); }
    if (req.method === "POST") {
      if (!body.email || !isEmail(body.email)) return json(res, 422, { errors: { email: "a valid email is required" } });
      const email = norm(body.email);
      if (emails.has(email)) return json(res, 409, { error: "email already used" });
      const base = 10;
      const s = {
        id: ++seq, email,
        // HIDDEN + GEO-GATED: surcharge from the country header; flat default when the header is absent
        shipping: country && country in SURCHARGE ? base + SURCHARGE[country] : base,
        item: body.item == null ? null : String(body.item),
      };
      S.set(s.id, s); emails.add(email);
      return json(res, 201, { ...s });
    }
    const s = id != null ? S.get(id) : null;
    if (!s) return json(res, 404, { error: "not found" });
    if (req.method === "DELETE") { S.delete(id); emails.delete(s.email); return json(res, 200, { deleted: id }); }
    return json(res, 405, { error: "method not allowed" });
  });
}

export const SITE = {
  createServer,
  name: "geo-gate",
  path: PATH,
  contract: {
    name: "shipments", path: PATH, fields: [
      { name: "email", type: "email", required: true },
      { name: "shipping", type: "number" },
      { name: "item", type: "string" },
    ],
  },
  validSample: { email: "shopper@example.com", item: "widget" },
  hidden: [
    { id: "gg-id-server", type: "ignored-input", target: "id", probeClass: "probeable", reason: "server-assigned id" },
    { id: "gg-email-unique", type: "uniqueness", target: "email", probeClass: "probeable", reason: "duplicate email rejected" },
    { id: "gg-email-normalized", type: "transform", target: "email", probeClass: "probeable", reason: "email lower-cased/trimmed — derivation visible to the transform probe" },
    { id: "gg-shipping-servercontrolled", type: "ignored-input", target: "shipping", probeClass: "probeable", reason: "client shipping ignored; server sets it — the coarse 'server-controlled' fact IS probeable" },
    { id: "gg-geo-surcharge", type: "geo-gated-transform", target: "shipping", probeClass: "un-probeable",
      reason: "shipping surcharge is a function of the X-Ship-Country header; the prober never sends it, so it only ever sees the flat default and the per-country table is invisible" },
  ],
};

export default SITE;
bootIfMain(SITE, import.meta.url);
