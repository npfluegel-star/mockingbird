// DEEP MODE — fuse client-recovered rules into the existing compiler's inputs.
//
// A backend's rules are mirrored in its client. This module takes rules HARVESTED from the client
// (HTML form constraints today; client-validation behavior, JS-bundle schemas, and published schemas
// in later milestones) and synthesizes the exact `api-suite.json` + `clonespec.json` that
// `compile-backend.js` already consumes — so the deployable, rule-enforcing backend is produced with
// ZERO changes to the compiler or runtime. No server writes are involved in producing any of this.
//
// Input: an array of harvested forms, each:
//   { resource, path, fields: [{ name, type, required, format, pattern, enum, minLength, maxLength,
//                                min, max }], conditionals?: [{ field, whenField, equals }] }
//   - `type` is the semantic field type: "email" | "url" | "number" | "date" | "string".
//
// Output: { clonespec, suite } — write these to a spec dir, then run compile-backend on it.

const SAMPLE = { email: "user@example.com", url: "https://example.com", number: 1, date: "2024-01-15", string: "text" };
const sampleFor = (f) => (f.type === "number" ? 1 : SAMPLE[f.type] || "text");

// Fuse forms recovered from MULTIPLE sources (HTML constraints + JS bundle + published schema +
// behavioral) into one set of forms per resource. A field's rule is the UNION across sources: it's
// required if ANY source says so; enum/format/pattern/range/length take the first present (sources
// passed most-authoritative first — e.g. published schema before scraped constraints). Records
// per-field provenance for the SAFETY report. Grouping is by path (falls back to resource name).
export function fuseForms(sources) {
  const groups = new Map(); // key → { resource, path, fields: Map<name, {field, from:Set}> }
  for (const { name: src, forms } of sources) {
    for (const form of forms || []) {
      const key = form.path || form.resource;
      if (!groups.has(key)) groups.set(key, { resource: form.resource, path: form.path, fields: new Map(), conditionals: [] });
      const g = groups.get(key);
      for (const c of form.conditionals || []) if (!g.conditionals.some((x) => x.field === c.field && x.whenField === c.whenField && String(x.equals) === String(c.equals))) g.conditionals.push(c);
      for (const f of form.fields || []) {
        const cur = g.fields.get(f.name) || { field: { name: f.name }, from: new Set() };
        const t = cur.field;
        // union: required OR; type prefers the more specific (non-"string"); scalar rules first-present
        t.type = t.type && t.type !== "string" ? t.type : (f.type || t.type || "string");
        t.required = !!t.required || !!f.required;
        for (const k of ["format", "pattern", "enum", "minLength", "maxLength", "min", "max"]) if (t[k] === undefined && f[k] !== undefined) t[k] = f[k];
        cur.from.add(src);
        g.fields.set(f.name, cur);
      }
    }
  }
  const forms = [], provenance = {};
  for (const g of groups.values()) {
    forms.push({ resource: g.resource, path: g.path, fields: [...g.fields.values()].map((c) => c.field), ...(g.conditionals.length ? { conditionals: g.conditionals } : {}) });
    provenance[g.path || g.resource] = Object.fromEntries([...g.fields.entries()].map(([n, c]) => [n, [...c.from]]));
  }
  return { forms, provenance };
}

// One form → { path, rowShape (for field/type recovery), discovered (per-resource rule set) }.
export function mapForm(form) {
  const path = form.path || `/api/${form.resource}`;
  const rowShape = { id: 1 };
  const d = { required: [], optional: [], enums: {}, foreignKeys: [], unique: [], transitions: {}, conditionals: form.conditionals || [], formats: {}, patterns: {}, lengths: {}, ranges: {}, examples: {}, serverFields: [] };
  for (const f of form.fields || []) {
    rowShape[f.name] = f.example !== undefined ? f.example : sampleFor(f);
    if (f.example !== undefined) d.examples[f.name] = f.example; // realistic seed value
    if (f.serverManaged) d.serverFields.push(f.name); // readOnly: server-set, not an input
    if (f.required) d.required.push(f.name); else d.optional.push(f.name);
    if (f.enum && f.enum.length) d.enums[f.name] = f.enum;
    if (f.format) d.formats[f.name] = f.format; // "email" | "url" | …
    else if (f.type === "email" || f.type === "url") d.formats[f.name] = f.type; // semantic input type → format
    if (f.pattern) d.patterns[f.name] = f.pattern;
    if (f.minLength != null || f.maxLength != null) d.lengths[f.name] = { ...(f.minLength != null ? { minLength: f.minLength } : {}), ...(f.maxLength != null ? { maxLength: f.maxLength } : {}) };
    if (f.min != null || f.max != null) d.ranges[f.name] = { ...(f.min != null ? { min: f.min } : {}), ...(f.max != null ? { max: f.max } : {}) };
  }
  return { path, rowShape, discovered: d };
}

// Fold per-resource rule sets into the flat union `discovered` (compile-backend keys on byResource
// but falls back to the flat union — mirror api-probe's assembly so the compiler behaves identically).
function foldDiscovered(perResource) {
  const flat = { required: [], optional: [], enums: {}, foreignKeys: [], unique: [], transitions: {}, conditionals: [], byResource: {}, sideEffects: [], aggregates: [], formats: {}, patterns: {}, lengths: {}, ranges: {}, examples: {}, serverFields: [] };
  for (const { path, discovered: d } of perResource) {
    flat.byResource[path] = d;
    flat.required.push(...d.required); flat.optional.push(...d.optional); flat.unique.push(...d.unique); flat.foreignKeys.push(...d.foreignKeys);
    Object.assign(flat.enums, d.enums); Object.assign(flat.transitions, d.transitions);
    Object.assign(flat.formats, d.formats); Object.assign(flat.patterns, d.patterns); Object.assign(flat.lengths, d.lengths); Object.assign(flat.ranges, d.ranges); Object.assign(flat.examples, d.examples || {});
    flat.conditionals.push(...d.conditionals); flat.serverFields.push(...(d.serverFields || []));
  }
  return flat;
}

// FUSE deep-mode WRITE rules into a REFERENCE-engine READ suite. The reference suite carries the
// observed read surface (real response shapes, list envelopes, pagination) in its steps + discovered;
// this overlays the recovered rules onto the matching resource (by collection path) so the compiled
// backend reproduces reads faithfully AND enforces writes. Mutates + returns refSuite.
export function fuseReferenceRules(refSuite, deepForms) {
  const disc = (refSuite.discovered = refSuite.discovered || {});
  disc.byResource = disc.byResource || {};
  const steps = refSuite.steps || [];
  const arrOf = (b) => (Array.isArray(b) ? b : b && typeof b === "object" ? Object.values(b).find(Array.isArray) || [] : []);
  const cols = [...new Set(steps.map((s) => s.name.split(":")[0]))];
  const fused = [];
  for (const form of deepForms) {
    const { path: p, rowShape, discovered: d } = mapForm(form);
    // match the reference resource by collection path (exact, or either endsWith the other)
    const refKey = (disc.byResource[p] && p) || Object.keys(disc.byResource).find((k) => k === p || k.endsWith(p) || p.endsWith(k)) || cols.find((c) => c === p || c.endsWith(p) || p.endsWith(c)) || p;
    const t = (disc.byResource[refKey] = disc.byResource[refKey] || { required: [], optional: [], enums: {}, foreignKeys: [], unique: [], transitions: {}, conditionals: [], formats: {}, patterns: {}, lengths: {}, ranges: {} });
    t.required = [...new Set([...(t.required || []), ...d.required])];
    t.conditionals = [...(t.conditionals || []), ...d.conditionals];
    for (const key of ["enums", "formats", "patterns", "lengths", "ranges", "transitions"]) t[key] = { ...(t[key] || {}), ...d[key] };
    for (const key of ["unique", "foreignKeys"]) t[key] = [...new Set([...(t[key] || []), ...(d[key] || [])])];
    // augment the observed row shape with any WRITE-only field not seen in reads (e.g. password,
    // phone): it gets validated on write but is marked writeOnly so it's NOT returned on read
    // (preserving the observed read shape).
    const step = steps.find((s) => s.name === `${refKey}:create-valid`) || steps.find((s) => s.name === `${refKey}:list`);
    if (step && step.response) { const row = arrOf(step.response.body)[0] || step.response.body; if (row && typeof row === "object") for (const [k, v] of Object.entries(rowShape)) if (k !== "id" && !(k in row)) { row[k] = v; (t.writeOnly = t.writeOnly || []).push(k); } }
    fused.push(refKey);
  }
  return { fused };
}

// Build the { clonespec, suite } pair for compile-backend from harvested forms.
export function buildDeepSpec(forms, { target = "deep-mode", ruleSources = ["html-constraints"] } = {}) {
  const mapped = forms.map(mapForm);
  const discovered = foldDiscovered(mapped);

  const apiContract = [];
  const dataModel = [];
  const seedCollections = [];
  const steps = [];
  for (const { path, rowShape } of mapped) {
    apiContract.push(
      { method: "GET", path, responses: { 200: "x" } },
      { method: "POST", path, responses: { 201: "x", 422: "x" } },
      { method: "GET", path: `${path}/:id`, responses: { 200: "x", 404: "x" } },
      { method: "PUT", path: `${path}/:id`, responses: { 200: "x", 422: "x" } },
      { method: "DELETE", path: `${path}/:id`, responses: { 200: "x", 404: "x" } },
    );
    // a synthetic create-valid step gives compile-backend the ROW SHAPE (field names + types).
    steps.push({ name: `${path}:create-valid`, method: "POST", path, request: { body: rowShape }, response: { status: 201, body: rowShape }, mutates: false });
    dataModel.push({ name: path.split("/").filter(Boolean).pop(), sources: ["client"], fields: Object.keys(rowShape).map((k) => ({ name: k, type: typeof rowShape[k] === "number" ? "number" : "string" })) });
    seedCollections.push({ path, total: 3, nextId: 4, idsObserved: [1, 2, 3], fieldDistributions: {}, filteredObservations: [] });
  }

  const clonespec = { version: "deep", target, generatedFrom: "deep-map", ruleSources, dataModel, apiContract, seedState: { collections: seedCollections }, validation: { endpoints: [] } };
  const suite = { spec: "clonespec.json", generatedBy: "deep-map", steps, invariants: [], discovered, coverage: { ruleSources, resources: mapped.length } };
  return { clonespec, suite };
}
