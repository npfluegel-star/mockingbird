// DEEP MODE — harvest CLIENT-SIDE business rules from a page's HTML form constraints. Fully
// read-only (no submit, no network): it only reads DOM attributes and <select> option VALUES —
// never the user's typed content (IP-clean). Output feeds deep-map.js.

// The in-page extractor (serialized into the browser via page.evaluate). Returns one record per
// non-login form: { action, fields:[{name,type,required,pattern,minLength,maxLength,min,max,enum}] }.
function extractForms() {
  const num = (v) => (v == null || v === "" ? undefined : isNaN(Number(v)) ? v : Number(v));
  return [...document.forms].map((form) => {
    if (form.querySelector("input[type=password]")) return null; // login forms → out of scope
    const seen = new Set();
    const fields = [...form.elements].filter((el) => {
      const t = (el.type || "").toLowerCase();
      if (!el.name || seen.has(el.name)) return false;
      if (["submit", "button", "reset", "image", "hidden", "password", "file"].includes(t)) return false;
      seen.add(el.name); return true;
    }).map((el) => {
      const tag = el.tagName.toLowerCase();
      let type = "string", en;
      if (tag === "select") en = [...el.options].map((o) => o.value).filter((v) => v !== "");
      else { const t = (el.type || "text").toLowerCase(); type = t === "email" ? "email" : t === "url" ? "url" : (t === "number" || t === "range") ? "number" : (t === "date" || t === "datetime-local" || t === "month" || t === "week") ? "date" : "string"; }
      return {
        name: el.name, type,
        required: !!el.required,
        pattern: el.getAttribute("pattern") || undefined,
        minLength: el.getAttribute("minlength") != null ? Number(el.getAttribute("minlength")) : undefined,
        maxLength: el.getAttribute("maxlength") != null ? Number(el.getAttribute("maxlength")) : undefined,
        min: num(el.getAttribute("min")),
        max: num(el.getAttribute("max")),
        enum: en && en.length ? en : undefined,
      };
    });
    return { action: form.getAttribute("action") || "", selector: form.id ? "#" + form.id : null, fields };
  }).filter((f) => f && f.fields.length);
}

// Turn a raw form's `action` into a resource path + name. Reuses the API base when the action is a
// bare path; falls back to a synthesized name when there's no usable action.
function pathOf(action, base, i) {
  let p = action;
  try { p = new URL(action, base || "http://x").pathname; } catch { /* keep raw */ }
  if (!p || p === "/") return { path: `/api/resource${i + 1}`, resource: `resource${i + 1}` };
  const resource = p.split("/").filter(Boolean).pop() || `resource${i + 1}`;
  return { path: p, resource };
}

// Pure normalizer: raw extractor output → deep-map form shape. Strips undefined keys.
export function normalizeForms(rawForms, base) {
  return (rawForms || []).map((form, i) => {
    const { path, resource } = pathOf(form.action, base, i);
    const fields = form.fields.map((f) => {
      const out = { name: f.name, type: f.type, required: !!f.required };
      for (const k of ["pattern", "minLength", "maxLength", "min", "max", "enum"]) if (f[k] !== undefined) out[k] = f[k];
      return out;
    });
    return { resource, path, selector: form.selector || undefined, fields };
  });
}

// Playwright entry: harvest constraints from a loaded page (read-only).
export async function harvestConstraints(page, { base } = {}) {
  const raw = await page.evaluate(extractForms);
  return normalizeForms(raw, base);
}

export { extractForms }; // exported for testing the in-page logic in isolation
