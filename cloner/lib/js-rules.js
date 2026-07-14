// DEEP MODE — recover validation RULES from a shipped JS bundle, statically. Modern SPAs encode
// their business rules as a validation schema (zod / yup / joi) that ships in the client bundle.
// We scan the source text for those schemas and extract the RULES (never re-emit the code — IP-clean,
// like reading a reference, not copying it). Read-only: this only reads text already sent to the
// browser. Best-effort: heavily mangled bundles degrade to Tier-3 (recover what's still legible).
//
// Output: an array of recovered schemas, each { lib, fields: [<deep-map field spec>] }, i.e. the
// same field shape constraints.js/schema-probe.js produce, so it fuses through deep-map unchanged.

// Extract the balanced `{...}` object body starting at the `{` index `open`.
function braceBody(src, open) {
  let depth = 0, inStr = null;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (inStr) { if (c === "\\") i++; else if (c === inStr) inStr = null; continue; }
    if (c === '"' || c === "'" || c === "`") inStr = c;
    else if (c === "{") depth++;
    else if (c === "}") { depth--; if (depth === 0) return src.slice(open + 1, i); }
  }
  return null;
}

// Split an object body into top-level `key: value` properties (comma-separated at depth 0).
function topLevelProps(body) {
  const props = []; let depth = 0, inStr = null, start = 0;
  for (let i = 0; i <= body.length; i++) {
    const c = body[i];
    if (i === body.length || (c === "," && depth === 0 && !inStr)) { const seg = body.slice(start, i).trim(); if (seg) props.push(seg); start = i + 1; continue; }
    if (inStr) { if (c === "\\") i++; else if (c === inStr) inStr = null; continue; }
    if (c === '"' || c === "'" || c === "`") inStr = c;
    else if (c === "{" || c === "(" || c === "[") depth++;
    else if (c === "}" || c === ")" || c === "]") depth--;
  }
  return props;
}

const KEY_RE = /^\s*(?:["']([^"']+)["']|([A-Za-z_$][\w$]*))\s*:/;
const enumArray = (s) => { const m = /\[([^\]]*)\]/.exec(s); return m ? m[1].split(",").map((x) => x.trim().replace(/^["'`]|["'`]$/g, "")).filter(Boolean) : null; };

// Parse one property's validation chain into a deep-map field spec (or null if not a schema chain).
function parseChain(key, expr) {
  const f = { name: key };
  const num = /\b(?:z|zod)?\.?number\(|yup\.number\(|Joi\.number\(|\.number\(\)/.test(expr) || /number\(\)/.test(expr);
  const isString = /string\(\)/.test(expr);
  const isEnum = /\.(enum|oneOf)\(/.test(expr) || /z\.enum\(/.test(expr);
  const looksSchema = isString || num || isEnum || /\.(required|email|url|min|max|regex|matches|uuid|length|nonempty)\(/.test(expr);
  if (!looksSchema) return null;

  f.type = num ? "number" : "string";
  // required: zod defaults to required (optional unless .optional/.nullish/.nullable); yup/joi require explicit .required()
  const isZod = /\bz(?:od)?\./.test(expr);
  if (isZod) f.required = !/\.(optional|nullish|nullable)\(/.test(expr);
  else f.required = /\.required\(/.test(expr);
  if (/\.nonempty\(/.test(expr)) f.required = true;

  if (/\.email\(/.test(expr)) { f.type = "email"; f.format = "email"; }
  else if (/\.url\(/.test(expr)) { f.type = "url"; f.format = "url"; }

  const en = enumArray(expr.slice(expr.search(/\.(enum|oneOf)\(|z\.enum\(/)));
  if (isEnum && en && en.length) f.enum = en;

  const rx = /\.(?:regex|matches)\(\s*\/((?:\\.|[^/\\])+)\//.exec(expr);
  if (rx) f.pattern = rx[1];

  const minM = /\.min\(\s*(-?\d+(?:\.\d+)?)/.exec(expr); const maxM = /\.max\(\s*(-?\d+(?:\.\d+)?)/.exec(expr); const lenM = /\.length\(\s*(\d+)/.exec(expr);
  if (num) { if (minM) f.min = Number(minM[1]); if (maxM) f.max = Number(maxM[1]); }
  else { if (minM) f.minLength = Number(minM[1]); if (maxM) f.maxLength = Number(maxM[1]); if (lenM) { f.minLength = Number(lenM[1]); f.maxLength = Number(lenM[1]); } }
  return f;
}

// Scan source for schema object literals: z.object({...}) / yup.object({...}) / Joi.object({...}) /
// object({...}).  Returns [{ lib, fields }].
export function extractJsRules(src) {
  const out = [];
  const re = /\b(z|zod|yup|Yup|Joi|joi)\s*\.\s*object\s*\(\s*\{/g;
  let m;
  while ((m = re.exec(src))) {
    const open = src.indexOf("{", m.index + m[0].length - 1);
    const body = braceBody(src, open);
    if (!body) continue;
    const fields = [];
    for (const prop of topLevelProps(body)) {
      const km = KEY_RE.exec(prop); if (!km) continue;
      const key = km[1] || km[2];
      const expr = prop.slice(km[0].length);
      const f = parseChain(key, expr);
      if (f && key !== "id") fields.push(f);
    }
    if (fields.length) out.push({ lib: m[1].toLowerCase(), fields });
  }
  return out;
}

// Convenience: recovered schemas → deep-map "forms" (caller supplies resource/path association).
export function rulesToForms(schemas, { resource = "resource", path } = {}) {
  return schemas.map((s, i) => ({ resource: schemas.length > 1 ? `${resource}${i + 1}` : resource, path: path || `/api/${resource}s`, fields: s.fields }));
}
