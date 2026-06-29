// Observe seed-state and validation behavior from captured network + DOM, so the one-shot
// brief can PIN them instead of leaving a fresh agent to guess. These were the two
// under-specified things that made the validation probes capture-fail:
//   (1) seed counts / ids / filter distributions (a list's N rows, the next created id),
//   (2) the 422 render flow (which fields error, the error element, server-not-client).
// Everything here is deterministic aggregation of observed data — never invented.

// Find the array-of-objects payload in a list response, whatever the wrapper key
// (`{contacts:[...]}`, `{data:[...]}`, or a bare array).
function findItemArray(body) {
  if (Array.isArray(body)) return body.every((x) => x && typeof x === "object") ? body : null;
  if (!body || typeof body !== "object") return null;
  for (const v of Object.values(body)) {
    if (Array.isArray(v) && v.length && v.every((x) => x && typeof x === "object")) return v;
  }
  return null;
}

const stripQuery = (url) => (url || "").split("?")[0];
const queryOf = (url) => {
  const i = (url || "").indexOf("?");
  return i === -1 ? "" : url.slice(i + 1);
};

// Per collection: seed total, observed ids → nextId, enum-field value distributions, and
// the per-filter row counts (so `?status=Lead → 1` is explicit, not reverse-engineered).
export function inferSeedState(network) {
  const lists = network.filter((e) => e.method === "GET" && e.status === 200 && findItemArray(e.responseBody));
  const byPath = new Map();
  for (const e of lists) {
    const path = stripQuery(e.url);
    if (!byPath.has(path)) byPath.set(path, []);
    byPath.get(path).push(e);
  }
  // also note the largest created id per path (POST 201) so nextId accounts for creates
  const maxCreatedId = new Map();
  for (const e of network) {
    if (e.method === "POST" && e.status === 201 && e.responseBody && typeof e.responseBody.id === "number") {
      const path = stripQuery(e.url);
      maxCreatedId.set(path, Math.max(maxCreatedId.get(path) ?? 0, e.responseBody.id));
    }
  }

  const collections = [];
  for (const [path, entries] of byPath) {
    // baseline = the response with the MOST items (the unfiltered list)
    const baseline = entries.reduce((a, b) => (findItemArray(b.responseBody).length > findItemArray(a.responseBody).length ? b : a));
    const items = findItemArray(baseline.responseBody);
    const ids = items.map((it) => it.id).filter((v) => typeof v === "number");
    const maxId = Math.max(0, ...ids, (maxCreatedId.get(path) ?? 0) - 1);
    const nextId = ids.length || maxCreatedId.has(path) ? maxId + 1 : undefined;

    // enum-like field distributions (≤6 distinct scalar values across items)
    const fieldDistributions = {};
    const fieldNames = new Set();
    for (const it of items) for (const k of Object.keys(it)) fieldNames.add(k);
    for (const f of fieldNames) {
      const vals = items.map((it) => it[f]).filter((v) => v !== undefined && (typeof v === "string" || typeof v === "boolean" || typeof v === "number"));
      if (vals.length !== items.length) continue; // present on every item
      const distinct = new Set(vals);
      // enum-like ONLY: values must REPEAT (distinct < count) so a unique field — id, name,
      // email, free text — is never dumped. This keeps the brief content-free (and avoids
      // leaking real-site PII) while still pinning a true category distribution (e.g. status).
      if (distinct.size < 2 || distinct.size > 6 || distinct.size >= vals.length) continue;
      const dist = {};
      for (const v of vals) dist[v] = (dist[v] || 0) + 1;
      fieldDistributions[f] = dist;
    }

    const filteredObservations = entries
      .filter((e) => queryOf(e.url))
      .map((e) => ({ query: queryOf(e.url), count: findItemArray(e.responseBody).length }));

    collections.push({ path, total: items.length, ...(nextId !== undefined ? { nextId } : {}), idsObserved: ids, fieldDistributions, filteredObservations });
  }
  return { collections };
}

// Collect every error element's target field + the form's novalidate flag from the DOM.
function findErrorElements(trees) {
  const fields = new Set();
  let hasErrorClass = false;
  let noValidateForms = false;
  for (const tree of trees)
    (function walk(n) {
      if (!n) return;
      if (n.dataError) fields.add(n.dataError);
      if ((n.classes || []).includes("error")) hasErrorClass = true;
      if (n.noValidate) noValidateForms = true;
      for (const c of n.children || []) walk(c);
    })(tree);
  return { fields: [...fields], hasErrorClass, noValidateForms };
}

// Pull the field set out of a 422 body — keys of an `errors`/`error` map, else the body's
// own keys (a flat field→message object).
function errorFields(body) {
  if (!body || typeof body !== "object") return [];
  const map = body.errors || body.error || body;
  return map && typeof map === "object" && !Array.isArray(map) ? Object.keys(map) : [];
}

// The 422 endpoints (method/path/fields/shape) + the error element wiring + the flow text.
export function inferValidation(network, trees) {
  const seen = new Set();
  const endpoints = [];
  for (const e of network) {
    if (e.status !== 422 || !e.responseBody) continue;
    const path = stripQuery(e.url);
    const key = `${e.method} ${path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const fields = errorFields(e.responseBody);
    const wrap = e.responseBody.errors ? "errors" : e.responseBody.error ? "error" : null;
    endpoints.push({
      method: e.method,
      path,
      status: 422,
      fields,
      shape: wrap ? `{ ${wrap}: { ${fields.join(", ")} } }` : `{ ${fields.join(", ")} }`,
    });
  }
  const els = findErrorElements(trees);
  const sel = els.fields.length ? "[data-error]" : els.hasErrorClass ? ".error" : "[data-error], .error, [aria-invalid]";
  const flow =
    `Forms submit to the SERVER (no client-side validation block${els.noValidateForms ? "; the form is \`novalidate\`" : ""}). On HTTP 422 the returned ` +
    `field-error map is rendered into the matching \`${sel}\` element per field, making it non-empty ` +
    `(an error element starts EMPTY and is populated only on a 422).`;
  return { endpoints, errorElements: { selector: sel, fields: els.fields }, noValidateForms: els.noValidateForms, flow };
}
