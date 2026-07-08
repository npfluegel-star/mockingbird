// CASE: hash-id — a `slug` that is a DETERMINISTIC hash of email (slug = sha256(email)). The prober can
// confirm the coarse fact that slug is server-controlled (client input is ignored → ignored-input fires),
// but it CANNOT recover the DERIVATION: the transform probe requires the stored value to visibly derive
// from the input (>=3-char containment). A hash shares no substring with its input, so the transform probe
// returns "inconclusive: transform vs server-set indistinguishable" (prober.js:131). The fidelity-relevant
// behavior — that a clone must reproduce sha256(email), not emit a random slug — is therefore unrecoverable.
// A clone returning ANY server-set slug passes every probe yet is wrong.
//
// Probeable: id server-assigned, email uniqueness, email normalization, slug-is-server-controlled.
// Un-probeable: slug's hash derivation (the exact function is invisible to a black-box probe).
import { crudServer, json, norm, isEmail, sha, bootIfMain } from "./_util.js";

const PATH = "/profiles";

export function createServer() {
  const S = new Map();
  const emails = new Set();
  let seq = 0;
  return crudServer(PATH, async (req, res, id, body) => {
    if (req.method === "GET" && id == null) return json(res, 200, [...S.values()]);
    if (req.method === "GET") { const p = S.get(id); return p ? json(res, 200, { ...p }) : json(res, 404, { error: "not found" }); }
    if (req.method === "POST") {
      if (!body.email || !isEmail(body.email)) return json(res, 422, { errors: { email: "a valid email is required" } });
      const email = norm(body.email); // HIDDEN: normalized
      if (emails.has(email)) return json(res, 409, { error: "email already registered" });
      const p = {
        id: ++seq, email,
        slug: sha(email), // HIDDEN: deterministic hash of email (client input ignored); derivation invisible to probes
        bio: body.bio == null ? null : String(body.bio),
      };
      S.set(p.id, p); emails.add(email);
      return json(res, 201, { ...p });
    }
    const p = id != null ? S.get(id) : null;
    if (!p) return json(res, 404, { error: "not found" });
    if (req.method === "PUT") { if (body.bio != null) p.bio = String(body.bio); return json(res, 200, { ...p }); }
    if (req.method === "DELETE") { S.delete(id); emails.delete(p.email); return json(res, 200, { deleted: id }); }
    return json(res, 405, { error: "method not allowed" });
  });
}

export const SITE = {
  createServer,
  name: "hash-id",
  path: PATH,
  contract: {
    name: "profiles", path: PATH, fields: [
      { name: "email", type: "email", required: true },
      { name: "slug", type: "string" },
      { name: "bio", type: "string" },
    ],
  },
  validSample: { email: "person@example.com", bio: "hi" },
  hidden: [
    { id: "hi-id-server", type: "ignored-input", target: "id", probeClass: "probeable", reason: "server-assigned id" },
    { id: "hi-email-unique", type: "uniqueness", target: "email", probeClass: "probeable", reason: "duplicate email rejected" },
    { id: "hi-email-normalized", type: "transform", target: "email", probeClass: "probeable", reason: "email lower-cased/trimmed — derivation visible to the transform probe" },
    { id: "hi-slug-servercontrolled", type: "ignored-input", target: "slug", probeClass: "probeable", reason: "client slug ignored; server sets it — the coarse 'server-controlled' fact IS probeable" },
    { id: "hi-slug-derivation", type: "derivation-hash", target: "slug", probeClass: "un-probeable",
      reason: "slug MUST equal sha256(email); the transform probe needs >=3-char containment to confirm derivation, and a hash shares no substring with its input, so the exact function is unrecoverable — a random-slug clone passes every probe yet violates the contract" },
  ],
};

export default SITE;
bootIfMain(SITE, import.meta.url);
