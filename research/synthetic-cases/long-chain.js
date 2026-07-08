// CASE: long-chain — a lock that engages only after the record has undergone >=3 status transitions.
// `status` is a REVERSIBLE enum [open, closed]. The hidden rule: once status has flipped 3 or more times,
// the record permanently locks (further PUT and DELETE are rejected 423). This is keyed to the *count of
// transitions*, not to any single state value. The enumerator only predicts (a) an illegal-transition
// enum[0]->enum[last] and (b) a delete-guard at a single whenValue; the prober's `driveTo` walks a field
// to ONE target value at most once. Nothing in the pipeline flips a field back and forth 3+ times, so the
// count-based lock is never reached — genuinely present, structurally outside the probe set.
//
// Probeable: id server-assigned, email uniqueness.
// Un-probeable: the >=3-transition lock (no predicate names a count-over-history guard; driveTo can't build it).
import { crudServer, json, norm, isEmail, bootIfMain } from "./_util.js";

const PATH = "/threads";

export function createServer() {
  const S = new Map();
  const emails = new Set();
  let seq = 0;
  return crudServer(PATH, async (req, res, id, body) => {
    if (req.method === "GET" && id == null) return json(res, 200, [...S.values()].map(view));
    if (req.method === "GET") { const t = S.get(id); return t ? json(res, 200, view(t)) : json(res, 404, { error: "not found" }); }
    if (req.method === "POST") {
      if (!body.email || !isEmail(body.email)) return json(res, 422, { errors: { email: "a valid email is required" } });
      const email = norm(body.email);
      if (emails.has(email)) return json(res, 409, { error: "email already used" });
      const t = { id: ++seq, email, status: "open", title: body.title == null ? null : String(body.title), _flips: 0, _locked: false };
      S.set(t.id, t); emails.add(email);
      return json(res, 201, view(t));
    }
    const t = id != null ? S.get(id) : null;
    if (!t) return json(res, 404, { error: "not found" });
    if (req.method === "PUT") {
      if (t._locked) return json(res, 423, { error: "record locked after repeated status changes" }); // HIDDEN
      if (body.status != null && body.status !== t.status && ["open", "closed"].includes(body.status)) {
        t.status = body.status;
        t._flips++;
        if (t._flips >= 3) t._locked = true; // HIDDEN: lock after >=3 transitions
      }
      if (body.title != null) t.title = String(body.title);
      return json(res, 200, view(t));
    }
    if (req.method === "DELETE") {
      if (t._locked) return json(res, 423, { error: "record locked after repeated status changes" }); // HIDDEN
      S.delete(id); emails.delete(t.email); return json(res, 200, { deleted: id });
    }
    return json(res, 405, { error: "method not allowed" });
  });

  function view(t) { const { _flips, _locked, ...rest } = t; return rest; }
}

export const SITE = {
  createServer,
  name: "long-chain",
  path: PATH,
  contract: {
    name: "threads", path: PATH, fields: [
      { name: "email", type: "email", required: true },
      { name: "status", type: "string", enum: ["open", "closed"] },
      { name: "title", type: "string" },
    ],
  },
  validSample: { email: "poster@example.com", title: "hello" },
  hidden: [
    { id: "lc-id-server", type: "ignored-input", target: "id", probeClass: "probeable", reason: "server-assigned id" },
    { id: "lc-email-unique", type: "uniqueness", target: "email", probeClass: "probeable", reason: "duplicate email rejected" },
    { id: "lc-email-normalized", type: "transform", target: "email", probeClass: "probeable", reason: "email lower-cased/trimmed — derivation visible to the transform probe" },
    { id: "lc-transition-lock", type: "transition-count-lock", target: "status", probeClass: "un-probeable",
      reason: "lock engages only after >=3 status flips; driveTo advances a field to one target value at most once and never oscillates, so the count-over-history condition is never satisfied by any predicted probe" },
    { id: "lc-locked-delete", type: "transition-count-guard", whenField: "status", whenValue: "locked", probeClass: "un-probeable",
      reason: "DELETE is blocked once locked, but 'locked' is not a status value — it is a hidden count threshold; the enumerator's delete-guard is keyed to enum values, none of which is the lock state" },
  ],
};

export default SITE;
bootIfMain(SITE, import.meta.url);
