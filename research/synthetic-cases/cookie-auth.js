// CASE: cookie-auth — behaviors that only EXIST for an authenticated session (cookie from POST /login).
// The prober (cloner/lib/prober.js) issues stateless single requests carrying only {content-type}; it
// never logs in and never sends a Cookie. Two fields — `role` and `internal_note` — are invisible to an
// unauthenticated observer: they never appear in anonymous responses. Because contract recovery only
// sees the anonymous projection, these fields are ABSENT from the observable contract, so the enumerator
// never targets them and the prober never exercises their (real) server-side logic.
//
// Probeable: id server-assigned (ignored-input/id), email uniqueness.
// Un-probeable (present, but require the session the prober never holds → absent from the contract):
//   - role: elevated to "admin" only with an admin cookie, else forced "member" (ignored-input/role)
//   - internal_note: accepted + stored only for authenticated sessions (not-returned/internal_note)
import { crudServer, json, norm, isEmail, rand, bootIfMain } from "./_util.js";

const PATH = "/accounts";

export function createServer() {
  const S = new Map();
  const emails = new Set();
  const sessions = new Map(); // token -> { admin: bool }
  let seq = 0;

  // anonymous projection: role and internal_note NEVER appear (invisible without a session)
  const anon = (a) => ({ id: a.id, email: a.email, display_name: a.display_name });
  const full = (a) => ({ ...a });

  const handle = async (req, res, id, body) => {
    const cookie = req.headers["cookie"] || "";
    const m = /session=([a-f0-9]+)/.exec(cookie);
    const sess = m ? sessions.get(m[1]) : null;
    const view = sess ? full : anon;

    if (req.method === "GET" && id == null) return json(res, 200, [...S.values()].map(view));
    if (req.method === "GET") { const a = S.get(id); return a ? json(res, 200, view(a)) : json(res, 404, { error: "not found" }); }
    if (req.method === "POST") {
      if (!body.email || !isEmail(body.email)) return json(res, 422, { errors: { email: "a valid email is required" } });
      const email = norm(body.email);
      if (emails.has(email)) return json(res, 409, { error: "email already registered" });
      const a = {
        id: ++seq, email,
        role: sess && sess.admin && body.role === "admin" ? "admin" : "member", // HIDDEN + AUTH-GATED
        internal_note: sess && body.internal_note != null ? String(body.internal_note) : null, // HIDDEN + AUTH-GATED
        display_name: body.display_name == null ? null : String(body.display_name),
      };
      S.set(a.id, a); emails.add(email);
      return json(res, 201, view(a));
    }
    const a = id != null ? S.get(id) : null;
    if (!a) return json(res, 404, { error: "not found" });
    if (req.method === "PUT") {
      if (body.display_name != null) a.display_name = String(body.display_name);
      if (sess && body.internal_note != null) a.internal_note = String(body.internal_note);
      return json(res, 200, view(a));
    }
    if (req.method === "DELETE") { S.delete(id); emails.delete(a.email); return json(res, 200, { deleted: id }); }
    return json(res, 405, { error: "method not allowed" });
  };

  const crud = crudServer(PATH, handle);
  // wrap to add a login route (mints a cookie) — a flow the prober has no vocabulary for
  const inner = crud.listeners("request")[0];
  crud.removeAllListeners("request");
  crud.on("request", (req, res) => {
    if (req.url.startsWith("/login") && req.method === "POST") {
      const tok = rand(); sessions.set(tok, { admin: true });
      res.writeHead(200, { "Content-Type": "application/json", "Set-Cookie": `session=${tok}; Path=/` });
      return res.end(JSON.stringify({ ok: true }));
    }
    inner(req, res);
  });
  return crud;
}

export const SITE = {
  createServer,
  name: "cookie-auth",
  path: PATH,
  // observable contract = what an UNAUTHENTICATED observer recovers (role/internal_note never appear → omitted)
  contract: {
    name: "accounts", path: PATH, fields: [
      { name: "email", type: "email", required: true },
      { name: "display_name", type: "string" },
    ],
  },
  validSample: { email: "user@example.com", display_name: "User" },
  // AUTH: how the prober mints a session. Presence of this block flips the harness to the auth-aware path
  // (login → observe the authenticated projection → enumerate + probe the auth-gated fields it reveals).
  auth: { login: { path: "/login" } },
  hidden: [
    { id: "ca-id-server", type: "ignored-input", target: "id", probeClass: "probeable", reason: "server-assigned id — visible on any create" },
    { id: "ca-email-unique", type: "uniqueness", target: "email", probeClass: "probeable", reason: "duplicate email rejected — differential probe works" },
    { id: "ca-email-normalized", type: "transform", target: "email", probeClass: "probeable", reason: "email lower-cased/trimmed — derivation visible to the transform probe" },
    // Un-probeable for a STATELESS prober; PROBEABLE for the auth-aware prober (login → observe authed
    // projection → differential auth probe). See docs/auth-aware-probing.md.
    { id: "ca-role-gated", type: "auth-gated-value", target: "role", probeClass: "probeable",
      reason: "invisible without a session, but the auth-aware prober logs in, observes role in the authenticated projection, and confirms it is session-gated + server-controlled (arbitrary input forced to a default)" },
    { id: "ca-internal-note-authonly", type: "auth-gated-field", target: "internal_note", probeClass: "probeable",
      reason: "accepted/returned only to authenticated sessions; the auth-aware prober confirms it via a differential probe (present with the session cookie, absent without it)" },
  ],
};

export default SITE;
bootIfMain(SITE, import.meta.url);
