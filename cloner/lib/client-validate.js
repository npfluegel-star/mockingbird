// DEEP MODE — behavioral validation prober. Drives a live form's CLIENT-SIDE validation to recover
// rules that live only in runtime JS (react-hook-form / formik / vanilla) — invisible to HTML
// attributes, the JS bundle scan, or a published schema. Two read-safe signals:
//   (1) native HTML5 constraint API: el.validity flags + el.validationMessage (no submit, no network)
//   (2) custom inline error TEXT rendered on blur/change → classified by message keywords
// Plus the approved invalid-submit→422 path for SERVER-only rules (guard: only ever INVALID payloads,
// never a valid write). The error message text is used to CLASSIFY a rule, then discarded (IP-clean —
// our backend emits its own messages).

// ---- the intelligence: an error MESSAGE → a rule-kind (pure, unit-tested) --------------------
export function classifyMessage(msg, field = {}) {
  const m = String(msg || "").toLowerCase().trim();
  if (!m) return {};
  const out = {};
  const n = (re) => { const x = re.exec(m); return x ? Number(x.find((g, i) => i > 0 && g != null)) : undefined; };
  const isNum = field.type === "number";

  if (/required|can'?t be (blank|empty)|cannot be (blank|empty)|must not be (blank|empty)|should not be (blank|empty)|please (enter|provide|select|choose|fill)|is missing|field is mandatory|this field is required/.test(m)) out.required = true;

  if (/valid e-?mail|e-?mail address|must be an? e-?mail|enter a valid email/.test(m)) out.format = "email";
  else if (/valid url|valid link|must be a url|enter a valid (web ?)?address/.test(m)) out.format = "url";

  // length (mentions characters/letters) vs numeric range (no length keyword). Covers common
  // framework phrasings (HTML5, react-hook-form, class-validator/NestJS: "longer than or equal to N
  // characters", "must not be less than N", …).
  const lengthCtx = /char|character|letter|symbol|\blong(er)?\b|\bshort(er)?\b/.test(m);
  const minN = n(/(?:at least|minimum(?: of)?|min\.?|no fewer than|not be less than|greater than or equal to|longer than or equal to|>=?\s*)\s*(-?\d+)/);
  const maxN = n(/(?:at most|maximum(?: of)?|max\.?|no more than|up to|not be greater than|less than or equal to|shorter than or equal to|<=?\s*)\s*(-?\d+)/);
  if (minN != null) { if (lengthCtx) out.minLength = minN; else out.min = minN; }
  if (maxN != null) { if (lengthCtx) out.maxLength = maxN; else out.max = maxN; }
  if (/too short/.test(m) && minN == null) out.minLength = out.minLength || 1;
  void isNum;

  if (/must be one of|invalid (?:option|choice|selection|value)|not a valid (?:option|choice)|select a valid/.test(m)) out.enumHint = true;
  if (out.format === undefined && /invalid|does not match|doesn'?t match|wrong format|bad format|must match|not properly formatted/.test(m) && !out.minLength && !out.maxLength && !out.min && !out.max) out.formatHint = true;
  return out;
}

// merge a per-field probe record (native validity flags + collected messages) → a deep-map field spec
export function recordToField(rec) {
  const f = { name: rec.name, type: rec.type || "string" };
  const v = rec.validity || {};
  if (v.valueMissing) f.required = true;
  if (v.typeMismatch && (rec.inputType === "email" || /email/i.test(rec.name))) f.format = "email";
  if (v.typeMismatch && rec.inputType === "url") f.format = "url";
  if (v.patternMismatch && rec.pattern) f.pattern = rec.pattern;
  if (v.rangeUnderflow && rec.min != null) f.min = Number(rec.min);
  if (v.rangeOverflow && rec.max != null) f.max = Number(rec.max);
  if (v.tooShort && rec.minLength != null) f.minLength = Number(rec.minLength);
  if (v.tooLong && rec.maxLength != null) f.maxLength = Number(rec.maxLength);
  for (const msg of rec.messages || []) {
    const c = classifyMessage(msg, f);
    if (c.required) f.required = true;
    if (c.format && !f.format) f.format = c.format;
    for (const k of ["minLength", "maxLength", "min", "max"]) if (c[k] != null && f[k] == null) f[k] = c[k];
  }
  if (rec.enum && rec.enum.length) f.enum = rec.enum;
  return f;
}

// ---- Playwright driver (read-only; no submit) ------------------------------------------------
const INVALID_TRIALS = ["", "z%z", "1"]; // empty (required), junk (format/pattern), short/small

// probe one form's fields by setting invalid values + firing blur/change, reading native validity +
// inline error text. Returns a deep-map form { resource, path, fields }.
export async function probeFormValidation(page, form, { base, throttleMs = 60 } = {}) {
  const records = [];
  for (const field of form.fields) {
    const rec = await page.evaluate(({ formSel, name, trials }) => {
      const root = document.querySelector(formSel) || document;
      const el = root.querySelector(`[name="${name}"]`);
      if (!el) return { name, missing: true };
      const errText = () => {
        const ids = (el.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean);
        const near = [...ids.map((i) => document.getElementById(i)), el.parentElement && el.parentElement.querySelector('.error, [data-error], [role="alert"], .invalid-feedback, .field-error')].filter(Boolean);
        return near.map((n) => (n.textContent || "").trim()).filter(Boolean);
      };
      const out = { name, validity: {}, messages: [], inputType: (el.type || "").toLowerCase(), enum: el.tagName === "SELECT" ? [...el.options].map((o) => o.value).filter(Boolean) : undefined };
      for (const attr of ["pattern", "min", "max", "minLength", "maxLength"]) { const a = el.getAttribute(attr.toLowerCase()); if (a != null) out[attr] = a; }
      for (const v of trials) {
        el.value = v;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        el.dispatchEvent(new Event("blur", { bubbles: true }));
        if (typeof el.checkValidity === "function") { el.checkValidity(); const vd = el.validity; for (const k in vd) if (vd[k] && k !== "valid") out.validity[k] = true; if (el.validationMessage) out.messages.push(el.validationMessage); }
        for (const t of errText()) if (!out.messages.includes(t)) out.messages.push(t);
      }
      return out;
    }, { formSel: form.selector || "form", name: field.name, trials: INVALID_TRIALS });
    if (!rec.missing) records.push(rec);
    if (throttleMs) await page.waitForTimeout(throttleMs);
  }
  return { resource: form.resource, path: form.path, fields: records.map(recordToField) };
}

// ---- invalid-submit → 422 (approved: recovers SERVER-only rules) ----------------------------
// SAFETY: submits ONLY invalid data (empty required + junk email) — a guaranteed rejection, never a
// valid create. If the server nonetheless ACCEPTS it (2xx), the caller must treat that as a permissive
// server and NOT repeat (a row may have been created) — deep-crack guards on this.
export async function submitInvalidProbe(page, form, netEntries) {
  await page.evaluate(({ formSel, names }) => {
    const root = formSel ? document.querySelector(formSel) : document;
    for (const n of names) { const el = root && root.querySelector(`[name="${n}"]`); if (!el) continue; const isEmail = /email/i.test(n) || (el.type || "") === "email"; el.value = isEmail ? "not-an-email" : ""; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); }
  }, { formSel: form.selector, names: form.fields.map((f) => f.name) });
  const before = netEntries.length;
  await page.evaluate((formSel) => { const f = formSel ? document.querySelector(formSel) : document.querySelector("form"); if (!f) return; const btn = f.querySelector('[type=submit], button:not([type=button])'); if (btn) btn.click(); else if (f.requestSubmit) f.requestSubmit(); }, form.selector);
  await page.waitForTimeout(1000);
  return netEntries.slice(before).reverse().find((e) => /post|put/i.test(e.method)) || null;
}

// the field a validation message is about is usually its first token (class-validator/NestJS,
// yup, most frameworks: "title should not be empty", "price must not be less than 0").
const fieldFromMessage = (m) => {
  const s = String(m).trim();
  const each = /^each value in (\w+)/i.exec(s); if (each) return each[1]; // class-validator array items
  const w = s.split(/\s+/)[0];
  return /^[A-Za-z_][\w.]*$/.test(w) ? w.split(".")[0] : null;
};

// a captured 4xx validation response → recovered server rules. Handles the common shapes:
//   { errors: { field: msg } } · { message: { field: msg } } · { message: ["field msg", …] } (NestJS)
//   · a bare [ "field msg", … ] · a flat { field: msg }.
export function serverRulesFrom422(resp, { resource, path } = {}) {
  if (!resp || resp.status < 400 || resp.status >= 500) return null;
  const body = resp.responseBody;
  const pairs = []; // [field, messageText]
  const mapOf = (o) => Object.entries(o).forEach(([k, v]) => pairs.push([k, Array.isArray(v) ? String(v[0] || "") : String(v)]));
  const arrOf = (a) => a.filter((m) => typeof m === "string").forEach((m) => pairs.push([fieldFromMessage(m), m]));
  if (body && typeof body === "object") {
    if (body.errors && typeof body.errors === "object" && !Array.isArray(body.errors)) mapOf(body.errors);
    else if (Array.isArray(body.errors)) arrOf(body.errors);
    else if (Array.isArray(body.message)) arrOf(body.message);
    else if (body.message && typeof body.message === "object") mapOf(body.message);
    else if (Array.isArray(body)) arrOf(body);
    else if (!body.message && !body.error && !body.statusCode) mapOf(body); // flat { field: msg }
  }
  const byField = {};
  for (const [name, text] of pairs) {
    if (!name) continue;
    const f = byField[name] || (byField[name] = { name });
    const c = classifyMessage(text, f);
    if (c.required) f.required = true;
    if (c.format) f.format = c.format;
    for (const k of ["minLength", "maxLength", "min", "max"]) if (c[k] != null) f[k] = c[k];
  }
  const fields = Object.values(byField).filter((f) => Object.keys(f).length > 1);
  return fields.length ? { resource, path: path || (resp.url && resp.url.split("?")[0]), fields } : null;
}

// Direct invalid-API-POST probe for API-only sites (no form): posts a GUARANTEED-invalid body to a
// collection endpoint and returns the response. SAFETY: same as submitInvalidProbe — invalid data
// only (empty + a bad email), a guaranteed rejection, NEVER a valid write. The caller guards on 2xx.
export async function apiSubmitProbe(request, base, collectionPath, rowShape, { headers = {} } = {}) {
  const body = {};
  for (const k of Object.keys(rowShape || {})) { if (k === "id" || /(^|_)id$|At$|^(created|updated)/i.test(k)) continue; body[k] = /email/i.test(k) ? "not-an-email" : ""; }
  const r = await request(base, { method: "POST", path: collectionPath, headers: { "content-type": "application/json", ...headers }, body }).catch(() => null);
  return r ? { status: r.status, responseBody: r.body, url: collectionPath, method: "POST" } : null;
}

// detect CONDITIONAL requirement: set each field to sample values; if another field flips to
// required (native or via a new error), record `field required when whenField === value`.
export async function probeConditionals(page, form) {
  const conditionals = [];
  const names = form.fields.map((f) => f.name);
  for (const whenField of names) {
    const wf = form.fields.find((f) => f.name === whenField);
    const values = (wf && wf.enum) || ["Archived", "yes", "other", "1"];
    for (const val of values) {
      const nowRequired = await page.evaluate(({ formSel, whenField, val, names }) => {
        const root = document.querySelector(formSel) || document;
        const set = (n, v) => { const el = root.querySelector(`[name="${n}"]`); if (!el) return; el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); };
        set(whenField, val);
        const req = [];
        for (const n of names) { if (n === whenField) continue; const el = root.querySelector(`[name="${n}"]`); if (el && (el.required || el.getAttribute("aria-required") === "true")) req.push(n); }
        return req;
      }, { formSel: form.selector || "form", whenField, val, names });
      for (const field of nowRequired) if (!conditionals.some((c) => c.field === field && c.whenField === whenField)) conditionals.push({ field, whenField, equals: val });
    }
  }
  return conditionals;
}
