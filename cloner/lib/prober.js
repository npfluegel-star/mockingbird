// PROBER — turns a predicted behavior into an EXPERIMENT against a live API, letting the server's
// actual responses decide: confirmed / refuted / inconclusive. Rebuilt (D2 audit fixes) around two
// principles: (1) ROBUST I/O — unwrap response envelopes, resolve the created record, distinguish
// "field absent" from "no body"; (2) CONTROL EXPERIMENTS — never confirm a behavior a plainer
// explanation (generic validation, an unvaried unique field, an always-blocked verb, a missing
// required field) could produce. Anything that can't be set up cleanly → inconclusive, never a guess.

import { canonical } from "./vocab.js";

let SEQ = 0;
const RUN = Math.random().toString(36).slice(2, 8); // unique per process (avoid collisions with prior runs)
const freshTok = () => `${RUN}${++SEQ}`;
const freshEmail = () => `p${freshTok()}@example.com`;

const ENVELOPE_KEYS = ["data", "record", "result", "item"];
// unwrap a single-key envelope ({data:{…}} / {record:{…}}) to the actual record
function recordOf(body) {
  if (!body || typeof body !== "object") return null;
  if (Array.isArray(body)) return body;
  for (const k of ENVELOPE_KEYS) if (body[k] && typeof body[k] === "object") return body[k];
  return body;
}
const idOf = (rec) => { if (!rec || typeof rec !== "object") return null; for (const k of ["id", "_id", "uuid", "pk"]) if (rec[k] != null) return rec[k]; return null; };
const isScalar = (v) => v == null || ["string", "number", "boolean"].includes(typeof v);

export async function runProbe(prediction, base, resource, opts = {}) {
  const path = resource.path;
  const fields = resource.contract.fields || [];
  const fieldOf = (n) => fields.find((f) => f.name === n);
  const enumOf = (n) => fieldOf(n)?.enum;
  const sample = resource.validSample || {};
  const ANON = { "content-type": "application/json" };             // unauthenticated headers (the auth CONTROL)
  // AUTH CAPABILITY (additive): opts.cookie carries a session captured by login(). When absent, H === ANON
  // and every existing probe behaves byte-for-byte as before — auth is a header, not a new code path.
  const H = opts.cookie ? { ...ANON, cookie: opts.cookie } : ANON;
  const V = (verdict, evidence) => ({ verdict, evidence });

  const raw = async (method, p, body, headers = H) => {
    try { const r = await fetch(base + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; }
    catch (e) { return { status: 0, body: null }; }
  };
  // create → { status, ok, record, id }; record is unwrapped, populated-only. `headers` lets a probe run the
  // SAME create with (H) and without (ANON) the session, so the anonymous request is the built-in control.
  const create = async (body, headers = H) => { const r = await raw("POST", path, body, headers); const rec = r.status < 300 ? recordOf(r.body) : null; return { status: r.status, ok: r.status < 300, record: rec && Object.keys(rec).length ? rec : null, id: idOf(rec) }; };
  const getRec = async (id) => { const r = await raw("GET", `${path}/${id}`); return r.status < 300 ? recordOf(r.body) : null; };
  const del = async (id) => (await raw("DELETE", `${path}/${id}`)).status;
  // full-record PUT (many APIs full-replace) — GET current, merge changes, PUT the whole thing
  const fullPut = async (id, changes) => { const cur = (await getRec(id)) || {}; return raw("PUT", `${path}/${id}`, { ...cur, ...changes }); };

  // freshen every NON-ENUM string field so creates don't collide on an unseen unique/derived field, and
  // so a uniqueness probe can hold ONLY its target fixed. EXCEPTIONS: secrets/tokens don't need
  // uniqueness, and confirm-fields (passwordConfirm) must MIRROR their base — freshening them
  // independently breaks the coupling. `overrides` win before the mirror so a set base propagates.
  const freshBody = (overrides = {}) => {
    const b = { ...sample };
    for (const k of Object.keys(b)) {
      if (enumOf(k) || typeof b[k] !== "string") continue;
      if (/password|passwd|secret|token|confirm/i.test(k)) continue; // secrets: no uniqueness; confirm: mirrored below
      b[k] = /email/i.test(k) || fieldOf(k)?.type === "email" ? freshEmail() : `${b[k].replace(/[ _-]?#?\S*$/, "") || "v"}-${freshTok()}`;
    }
    Object.assign(b, overrides);
    for (const k of Object.keys(b)) { const m = k.match(/^(.*?)(confirm|confirmation)$/i); if (m && m[1] && m[1] in b) b[k] = b[m[1]]; } // mirror confirm→base
    return b;
  };

  // drive `field` to `value` via legal single steps (full-record PUT); returns whether it arrived
  const driveTo = async (id, field, value) => {
    const order = enumOf(field) || [];
    const targetIdx = order.indexOf(value);
    if (targetIdx < 0) return false;
    for (let i = 0; i <= targetIdx; i++) {
      const cur = await getRec(id); if (!cur) return false;
      if (String(cur[field]) === String(order[i])) continue;
      await fullPut(id, { [field]: order[i] });
    }
    const cur = await getRec(id); return cur && String(cur[field]) === String(value);
  };
  const isRejectStatus = (s) => s >= 400 && s < 500 && ![401, 403, 404, 405].includes(s); // a value/validation rejection (not auth/route)

  const t = prediction.type, target = prediction.target;
  try {
    // ---- ignored-input / forced-default / computed / server-set: client input is NOT stored verbatim ----
    if (["ignored-input", "forced-default", "computed", "server-set"].includes(t)) {
      const f = fieldOf(target);
      // a format-valid, distinctive sentinel per type (so the create isn't rejected for format)
      let sentinel;
      if (f?.enum) { const plain = await create(freshBody()); const seen = plain.record?.[target]; sentinel = f.enum.find((e) => String(e) !== String(seen)) ?? f.enum[0]; }
      else if (/number/.test(f?.type || "")) sentinel = 987654;
      else if (f?.type === "email" || /email/i.test(target)) sentinel = freshEmail();
      else sentinel = `SENT-${freshTok()}`;
      const c = await create(freshBody({ [target]: sentinel }));
      if (!c.ok || !c.record) return V("inconclusive", `create failed ${c.status} or no readable record`);
      if (!(target in c.record)) return V("inconclusive", `${target} not echoed — can't tell ignored from stored (try not-returned)`); // I2: absence ≠ ignored
      return String(c.record[target]) !== String(sentinel) ? V("confirmed", `sent ${target}=${sentinel}, stored ${c.record[target]}`) : V("refuted", `server stored client ${target}`);
    }

    // ---- not-returned: field is accepted on write but never in responses ----
    if (t === "not-returned") {
      const f = fieldOf(target);
      const val = f?.enum ? f.enum[0] : f?.type === "email" || /email/i.test(target) ? freshEmail() : `val-${freshTok()}`;
      const c = await create(freshBody({ [target]: val })); // N1: force-SET the field, then check it's absent
      if (!c.ok || !c.record) return V("inconclusive", `create failed ${c.status}`);
      return !(target in c.record) ? V("confirmed", `${target} sent but absent from response`) : V("refuted", `${target} present in response`);
    }

    // ---- uniqueness: a duplicate on target is rejected — AND attributable to target (control) ----
    if (t === "uniqueness") {
      if (!(target in sample)) return V("inconclusive", `${target} not a settable field — can't isolate`);
      const val = sample[target];
      const a = await create(freshBody({ [target]: val }));
      if (!a.ok) return V("inconclusive", `first create failed ${a.status}`);
      const b = await create(freshBody({ [target]: val })); // everything else fresh → only target repeats
      if (!isRejectStatus(b.status) && b.status !== 409) return V("refuted", `duplicate ${target} accepted ${b.status}`);
      // CONTROL: same setup but target VARIED must SUCCEED — else the rejection wasn't about target
      const ctl = await create(freshBody({ [target]: `${String(val)}-${freshTok()}` }));
      return ctl.ok ? V("confirmed", `duplicate ${target} rejected ${b.status}; varied-target control passed`) : V("inconclusive", `rejection not attributable to ${target} (varied control also failed ${ctl.status})`);
    }

    // ---- transform: stored form DIFFERS from the input (present + scalar) ----
    if (t === "transform") {
      const f = fieldOf(target);
      if (f?.enum) return V("inconclusive", `enum field — transform not probeable`);
      const input = f?.type === "email" || /email/i.test(target) ? `MiXeD-${freshTok()}@ExAmple.CO` : `MiXeD-${freshTok()}-Val`;
      const c = await create(freshBody({ [target]: input }));
      if (!c.ok || !c.record) return V("inconclusive", `create failed ${c.status}`);
      if (!(target in c.record)) return V("inconclusive", `${target} not returned — can't see transform (try not-returned)`);
      const got = c.record[target];
      if (!isScalar(got)) return V("inconclusive", `${target} returned as non-scalar`);
      if (String(got) === input) return V("refuted", `${target} stored verbatim`);
      // stored DIFFERS — but is it a transform OF the input, or a server-set value UNRELATED to it?
      // black-box these are indistinguishable unless the stored value visibly DERIVES from the input.
      const na = String(got).toLowerCase().replace(/[^a-z0-9]/g, ""), nb = input.toLowerCase().replace(/[^a-z0-9]/g, "");
      // significant containment only (≥3 chars) — a 1-char coercion like "0" isn't "derived from" the input
      const derived = na && nb && Math.min(na.length, nb.length) >= 3 && (na.includes(nb) || nb.includes(na));
      return derived ? V("confirmed", `input "${input}" stored transformed as "${got}"`) : V("inconclusive", `${target} stored value unrelated to input — transform vs server-set indistinguishable`);
    }

    // ---- illegal-transition: an illegal state change is rejected (legal control must pass) ----
    if (t === "illegal-transition") {
      const order = enumOf(target) || [];
      if (order.length < 2) return V("inconclusive", `${target} has no enum lifecycle`);
      // CONTROL: a legal transition from the initial state must succeed (proves PUT+transitions work at all)
      const ctl = await create(freshBody()); if (!ctl.ok || ctl.id == null) return V("inconclusive", `control create failed`);
      const init = (await getRec(ctl.id))?.[target];
      const legal = order.find((v) => String(v) !== String(init));
      const lr = await fullPut(ctl.id, { [target]: legal });
      if (lr.status >= 400) return V("inconclusive", `legal ${target} ${init}→${legal} rejected ${lr.status} — PUT/transition unusable here`);
      // now the illegal edge: drive to `from`, attempt →to
      const c = await create(freshBody()); if (!c.ok || c.id == null) return V("inconclusive", `create failed`);
      const from = prediction.from, to = prediction.to || order[order.length - 1];
      if (from != null && !(await driveTo(c.id, target, from))) return V("inconclusive", `could not reach ${target}=${from}`);
      const at = (await getRec(c.id))?.[target];
      if (String(at) === String(to)) return V("inconclusive", `already at ${to}`);
      const r = await fullPut(c.id, { [target]: to });
      return isRejectStatus(r.status) ? V("confirmed", `illegal ${target} ${at}→${to} rejected ${r.status}`) : V("refuted", `${target} ${at}→${to} accepted ${r.status}`);
    }

    // ---- delete-guard: delete blocked in a state — with a control that delete works OUTSIDE it ----
    if (t === "delete-guard") {
      const whenField = prediction.whenField, whenValue = prediction.whenValue;
      if (!whenField || !fieldOf(whenField)) return V("inconclusive", `no such guard field ${whenField}`);
      // CONTROL: a record NOT in the guarded state must delete successfully (else delete is just disabled)
      const ctl = await create(freshBody()); if (!ctl.ok || ctl.id == null) return V("inconclusive", `control create failed`);
      const ctlDel = await del(ctl.id);
      if (ctlDel >= 400) return V("refuted", `delete is disabled/blocked regardless of ${whenField} (${ctlDel}) — not a state guard`);
      // now a record driven INTO the guarded state must be blocked
      const g = await create(freshBody()); if (!g.ok || g.id == null) return V("inconclusive", `create failed`);
      if (!(await driveTo(g.id, whenField, whenValue))) return V("inconclusive", `could not reach ${whenField}=${whenValue}`);
      const s = await del(g.id);
      return s >= 400 ? V("confirmed", `delete blocked at ${whenField}=${whenValue} (${s}); control delete succeeded`) : V("refuted", `delete allowed at ${whenField}=${whenValue}`);
    }

    // ---- rejected-value: a hidden cap rejects an out-of-range value (differential; format-valid) ----
    if (t === "rejected-value") {
      const f = fieldOf(target);
      const ctrl = await create(freshBody()); // in-range value (from sample) must succeed
      if (!ctrl.ok) return V("inconclusive", `in-range control failed ${ctrl.status} — no value-rule to isolate`);
      // format-VALID but magnitude-excessive candidates (never an invalid-format string)
      const cands = /number/.test(f?.type || "") ? [1e9, -1000000]
        : (f?.type === "email" || /email/i.test(target)) ? ["a".repeat(400) + "@example.com"]
          : (f?.type === "url" || /url|uri/i.test(target)) ? ["https://example.com/" + "a".repeat(3000)]
            : ["x".repeat(3000)];
      for (const val of cands) {
        const c = await create(freshBody({ [target]: val }));
        if (isRejectStatus(c.status)) { const shown = String(val).length > 20 ? String(val).slice(0, 12) + "…" : val; return V("confirmed", `in-range ok; format-valid out-of-range ${target}=${shown} rejected ${c.status}`); }
      }
      return V("refuted", `format-valid out-of-range ${target} accepted — no real cap`);
    }

    // ---- auth-gated-field: a field accepted+returned ONLY for an authenticated session ----
    // Differential AUTH probe: same create with the session (H) vs without it (ANON). The unauthenticated
    // request is the CONTROL — it proves the field's absence is the SESSION's doing, not a generic drop.
    if (t === "auth-gated-field") {
      if (!opts.cookie) return V("inconclusive", `no session — cannot probe auth-gated field ${target} (login() first)`);
      const f = fieldOf(target);
      const val = f?.enum ? f.enum[0] : f?.type === "email" || /email/i.test(target) ? freshEmail() : `val-${freshTok()}`;
      const au = await create(freshBody({ [target]: val }));                       // authed create (H carries the cookie)
      if (!au.ok || !au.record) return V("inconclusive", `authed create failed ${au.status}`);
      if (!((target in au.record) && String(au.record[target]) === String(val))) return V("inconclusive", `${target} not stored/returned even with a session`);
      const an = await create(freshBody({ [target]: val }), ANON);                 // CONTROL: same write, no session
      const anonAbsent = !an.record || !(target in an.record);
      return anonAbsent ? V("confirmed", `${target} accepted+returned with a session (=${val}), absent without one`)
        : V("refuted", `${target} present without a session too — not auth-gated`);
    }

    // ---- auth-gated-value: a field visible ONLY under a session AND server-controlled (won't echo input) ----
    // Confirmed iff, with the session, an arbitrary sentinel is NOT stored verbatim (server forces the value)
    // AND without the session the field is not observable at all. Echoing arbitrary input → it's a plain
    // auth-gated-field, not a value gate (refuted, steering to the right mechanism).
    if (t === "auth-gated-value") {
      if (!opts.cookie) return V("inconclusive", `no session — cannot probe auth-gated value ${target} (login() first)`);
      const f = fieldOf(target);
      const sentinel = f?.type === "email" || /email/i.test(target) ? freshEmail() : `SENT-${freshTok()}`;
      const au = await create(freshBody({ [target]: sentinel }));                  // authed create
      if (!au.ok || !au.record) return V("inconclusive", `authed create failed ${au.status}`);
      if (!(target in au.record)) return V("inconclusive", `${target} not returned even with a session`);
      if (String(au.record[target]) === String(sentinel)) return V("refuted", `${target} echoes arbitrary input — not server-controlled (try auth-gated-field)`);
      const an = await create(freshBody({ [target]: sentinel }), ANON);            // CONTROL: no session
      const anonHidden = !an.record || !(target in an.record);
      return anonHidden ? V("confirmed", `${target} server-controlled under session (sent ${sentinel}, stored ${au.record[target]}), absent without one`)
        : V("refuted", `${target} observable without a session — not auth-gated`);
    }

    return V("inconclusive", `unprobeable type "${t}"`);
  } catch (e) { return V("inconclusive", `probe error: ${e.message || e}`); }
}

// LOGIN — the one new HTTP primitive: POST credentials to an auth endpoint and capture the session cookie
// so runProbe(..., { cookie }) can carry it. Returns the "name=value" pair (Path/HttpOnly attributes
// stripped) ready for a Cookie header, or null if no cookie was minted. Stateless everywhere else holds.
export async function login(base, { path = "/login", method = "POST", body } = {}) {
  try {
    const r = await fetch(base + path, { method, headers: { "content-type": "application/json" }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const setCookie = typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie()[0] : r.headers.get("set-cookie");
    if (!setCookie) return null;
    return setCookie.split(";")[0].trim(); // "session=abc123; Path=/" -> "session=abc123"
  } catch (e) { return null; }
}

// map a CONFIRMED prediction to an oracle ground-truth behavior — MECHANISM-EXACT (synonyms folded via
// the shared vocabulary, no cross-mechanism laundering); mechanism-blind views collapse explicitly.
export function matchesOracleBehavior(prediction, hidden) {
  return hidden.find((h) => canonical(h.type) === canonical(prediction.type) && String(h.target) === String(prediction.target));
}
