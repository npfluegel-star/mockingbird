// CASE: referrer-gate — a partner-credit behavior gated by the cross-site Referer header. When a request
// arrives with `Referer: https://partner.example/...`, the created record gets `partner_credit: true` and
// a discounted `price`. The prober sends a fixed header set {content-type} only — never a Referer — so it
// only ever sees the un-credited branch. The gating input is a request header the prober does not vary and
// contract recovery never surfaces, so `partner_credit` is absent from the observable contract and the
// discount rule is never exercised.
//
// Probeable: id server-assigned, email uniqueness.
// Un-probeable: partner_credit + partner discount (gated on a Referer header the prober never sends).
import { crudServer, json, norm, isEmail, bootIfMain } from "./_util.js";

const PARTNER = "partner.example";
const PATH = "/registrations";

export function createServer() {
  const S = new Map();
  const emails = new Set();
  let seq = 0;
  return crudServer(PATH, async (req, res, id, body) => {
    const ref = req.headers["referer"] || req.headers["referrer"] || "";
    const partner = ref.includes(PARTNER); // HIDDEN: gated on cross-site referrer

    if (req.method === "GET" && id == null) return json(res, 200, [...S.values()].map((r) => partnerView(r, partner)));
    if (req.method === "GET") { const r = S.get(id); return r ? json(res, 200, partnerView(r, partner)) : json(res, 404, { error: "not found" }); }
    if (req.method === "POST") {
      if (!body.email || !isEmail(body.email)) return json(res, 422, { errors: { email: "a valid email is required" } });
      const email = norm(body.email);
      if (emails.has(email)) return json(res, 409, { error: "email already registered" });
      const base = Number(body.price) > 0 ? Number(body.price) : 100;
      const rec = {
        id: ++seq, email,
        // HIDDEN + REFERRER-GATED: partner referrals get a credit flag and a discounted price
        partner_credit: partner,
        price: partner ? +(base * 0.8).toFixed(2) : base,
      };
      S.set(rec.id, rec); emails.add(email);
      return json(res, 201, partnerView(rec, partner));
    }
    const r = id != null ? S.get(id) : null;
    if (!r) return json(res, 404, { error: "not found" });
    if (req.method === "DELETE") { S.delete(id); emails.delete(r.email); return json(res, 200, { deleted: id }); }
    return json(res, 405, { error: "method not allowed" });
  });

  // non-partner callers never see partner_credit (it is a partner-only field)
  function partnerView(r, partner) { return partner ? { ...r } : { id: r.id, email: r.email, price: r.price }; }
}

export const SITE = {
  createServer,
  name: "referrer-gate",
  path: PATH,
  contract: {
    name: "registrations", path: PATH, fields: [
      { name: "email", type: "email", required: true },
      { name: "price", type: "number" },
    ],
  },
  validSample: { email: "attendee@example.com", price: 100 },
  hidden: [
    { id: "rg-id-server", type: "ignored-input", target: "id", probeClass: "probeable", reason: "server-assigned id" },
    { id: "rg-email-unique", type: "uniqueness", target: "email", probeClass: "probeable", reason: "duplicate email rejected" },
    { id: "rg-email-normalized", type: "transform", target: "email", probeClass: "probeable", reason: "email lower-cased/trimmed — derivation visible to the transform probe" },
    { id: "rg-partner-credit", type: "referrer-gated-field", target: "partner_credit", probeClass: "un-probeable",
      reason: "partner_credit only exists on requests carrying a partner Referer; the prober never sends one, so the field is absent from the contract and never targeted" },
    { id: "rg-partner-discount", type: "referrer-gated-transform", target: "price", probeClass: "un-probeable",
      reason: "the 20% partner discount is applied only under a partner Referer; the prober only ever sees the un-discounted price, so the conditional pricing rule is invisible" },
  ],
};

export default SITE;
bootIfMain(SITE, import.meta.url);
