// Turn a recovered CloneSpec into an ACTIVE API probe battery — the request sequence that
// exercises the backend so its behavior can be recorded and later replay-graded. This is the
// backend analog of the page conformance suite: a CRUD lifecycle + validation + filter cases,
// ordered, with variables captured from one response and templated into later requests.
//
//   buildApiProbePlan(cloneSpec, { allowMutations = true }) -> step[]
//   step = { name, method, path (may contain `{var}`), body?, mutates, capture?:{var:"id"},
//            expectStatus? }   // expectStatus is informational; grading is golden-vs-candidate
//
// Bodies are synthesized from the data model with content-free placeholder values (never the
// site's real content). When mutations are disallowed (a live third-party site), only read
// (GET) steps are emitted.

const stripId = (p) => p.replace(/\/:id$/, "");
const idParam = (p) => /\/:id$/.test(p);

// Pick a plausible, content-free value for a field by name/type, preferring an observed enum.
function valueFor(field, enums) {
  const n = field.name.toLowerCase();
  if (enums[field.name] && Object.keys(enums[field.name]).length) return Object.keys(enums[field.name])[0];
  if (/email/.test(n)) return "probe@example.com";
  if (/name/.test(n)) return "Probe Name";
  if (/phone|tel/.test(n)) return "+15555550123";
  if (/url|link|website/.test(n)) return "https://example.com";
  if (/(^|_)id$/.test(n)) return undefined; // server allocates ids
  if (/(count|qty|number|amount|age|price)/.test(n) || field.type === "number") return 1;
  if (field.type === "boolean") return true;
  if (/date|time|at$/.test(n)) return undefined; // server timestamps
  return `probe-${field.name}`;
}

// Top-level field names of a rendered object-shape string ("{ name: string, email: T }" →
// [name, email]). Depth-aware so nested objects/arrays don't leak inner keys.
function topLevelKeys(shape) {
  if (typeof shape !== "string") return null;
  const s = shape.trim();
  if (!s.startsWith("{") || !s.endsWith("}")) return null;
  const inner = s.slice(1, -1);
  const parts = [];
  let depth = 0, cur = "";
  for (const ch of inner) {
    if ("{[(".includes(ch)) depth++;
    else if ("}])".includes(ch)) depth--;
    if (ch === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts.map((p) => p.split(":")[0].trim()).filter((k) => /^\w+$/.test(k));
}

// fields a write endpoint ACTUALLY accepts: the request shape's keys if recovered, else the
// entity fields minus server-output fields (id/timestamps/operation-results like `deleted`).
const OUTPUT_FIELD = /^(id|deleted|created|updated|modified|removed)$|_id$|(created|updated|modified)_?at$/i;
function inputFieldNames(writeEndpoint, entity) {
  const fromShape = writeEndpoint && topLevelKeys(writeEndpoint.request);
  if (fromShape && fromShape.length) return fromShape;
  return (entity.fields || []).map((f) => f.name).filter((n) => !OUTPUT_FIELD.test(n));
}

// A valid request body for a write endpoint (content-free placeholder values).
function validBody(fieldNames, entity, enums) {
  const typeOf = (n) => ((entity.fields || []).find((f) => f.name === n) || {}).type;
  const body = {};
  for (const name of fieldNames) {
    if (OUTPUT_FIELD.test(name)) continue;
    const v = valueFor({ name, type: typeOf(name) }, enums);
    if (v !== undefined) body[name] = v;
  }
  return body;
}

export function buildApiProbePlan(spec, { allowMutations = true } = {}) {
  const contract = spec.apiContract || [];
  const entity = (spec.dataModel || [])[0] || { fields: [] };
  const seedCols = (spec.seedState && spec.seedState.collections) || [];
  const steps = [];

  // group endpoints into REST collections keyed by the collection path (/:id stripped)
  const byCollection = new Map();
  for (const ep of contract) {
    const col = stripId(ep.path);
    if (!byCollection.has(col)) byCollection.set(col, []);
    byCollection.get(col).push(ep);
  }

  for (const [col, eps] of byCollection) {
    const has = (m, item) => eps.some((e) => e.method === m && idParam(e.path) === item);
    const enums = (seedCols.find((c) => c.path === col) || {}).fieldDistributions || {};
    const isRest = has("GET", false) && has("POST", false) && has("GET", true);

    // ---- read probes (always safe) ----
    if (has("GET", false)) {
      steps.push({ name: `${col}:list`, method: "GET", path: col, mutates: false });
      // filter probes from observed field values
      for (const ep of eps) {
        for (const q of ep.query || []) {
          const dist = enums[q];
          if (dist && Object.keys(dist).length) {
            const v = Object.keys(dist)[0];
            steps.push({ name: `${col}:filter-${q}`, method: "GET", path: `${col}?${q}=${encodeURIComponent(v)}`, mutates: false });
          }
        }
      }
    }
    if (has("GET", true)) {
      // a definitely-absent id → 404 (read-only, safe)
      steps.push({ name: `${col}:missing-id`, method: "GET", path: `${col}/999999999`, mutates: false, expectStatus: 404 });
    }

    if (!allowMutations) continue;

    const postEp = eps.find((e) => e.method === "POST" && !idParam(e.path));
    const putEp = eps.find((e) => e.method === "PUT" && idParam(e.path));

    // ---- CRUD lifecycle (mutating) ----
    if (isRest) {
      const body = validBody(inputFieldNames(postEp, entity), entity, enums);
      steps.push({ name: `${col}:create-valid`, method: "POST", path: col, body, mutates: true, capture: { newId: "id" }, expectStatus: 201 });
      steps.push({ name: `${col}:read-created`, method: "GET", path: `${col}/{newId}`, mutates: false, expectStatus: 200 });
      if (has("PUT", true)) {
        const updBody = validBody(inputFieldNames(putEp, entity), entity, enums);
        const upd = { ...updBody, ...(updBody.name !== undefined ? { name: "Probe Updated" } : {}) };
        steps.push({ name: `${col}:update`, method: "PUT", path: `${col}/{newId}`, body: upd, mutates: true, expectStatus: 200 });
        steps.push({ name: `${col}:read-updated`, method: "GET", path: `${col}/{newId}`, mutates: false, expectStatus: 200 });
      }
      if (has("DELETE", true)) {
        steps.push({ name: `${col}:delete`, method: "DELETE", path: `${col}/{newId}`, mutates: true, expectStatus: 200 });
        steps.push({ name: `${col}:read-deleted`, method: "GET", path: `${col}/{newId}`, mutates: false, expectStatus: 404 });
      }
    }

    // ---- validation / error probes (mutating POST with bad input) ----
    if (has("POST", false)) {
      steps.push({ name: `${col}:create-invalid-empty`, method: "POST", path: col, body: {}, mutates: true, expectStatus: 422 });
      const inputNames = inputFieldNames(postEp, entity);
      const badEmailField = inputNames.find((n) => /email/i.test(n));
      if (badEmailField) {
        const bad = validBody(inputNames, entity, enums);
        bad[badEmailField] = "not-an-email";
        steps.push({ name: `${col}:create-bad-email`, method: "POST", path: col, body: bad, mutates: true, expectStatus: 422 });
      }
      steps.push({ name: `${col}:malformed-body`, method: "POST", path: col, body: "}{ not json", mutates: true, expectStatus: 400 });
    }

    // ---- DISCOVERY probes: actively MAP the input contract (move Tier-3 → Tier-1) ----
    // Each carries a `discover` tag so the result analyzer can read the rule it reveals.
    if (allowMutations && has("POST", false) && isRest) {
      const inputNames = inputFieldNames(postEp, entity);
      // required-vs-optional: POST omitting each field in turn → which produce a 422 naming it
      for (const f of inputNames) {
        const b = validBody(inputNames, entity, enums);
        delete b[f];
        steps.push({ name: `${col}:discover-required-${f}`, method: "POST", path: col, body: b, mutates: true, discover: { kind: "required", field: f } });
      }
      // enum-domain: an out-of-domain value for each enum field → 422 ⇒ the field is constrained
      for (const f of Object.keys(enums)) {
        if (!inputNames.includes(f)) continue;
        const b = validBody(inputNames, entity, enums);
        b[f] = "__mockingbird_out_of_domain__";
        steps.push({ name: `${col}:discover-enum-${f}`, method: "POST", path: col, body: b, mutates: true, discover: { kind: "enum", field: f, domain: Object.keys(enums[f]) } });
      }
      // foreign key: a bad reference for each *Id field → 422 ⇒ it's an FK constraint
      for (const f of inputNames) {
        if (f === "id" || !/(^|_)id$|[a-z]Id$/.test(f)) continue;
        const b = validBody(inputNames, entity, enums);
        b[f] = 999999999;
        steps.push({ name: `${col}:discover-fk-${f}`, method: "POST", path: col, body: b, mutates: true, discover: { kind: "fk", field: f } });
      }
      // uniqueness: create a marker, then re-create with the SAME unique-candidate value →
      // a 2nd-create 422 ⇒ that field is unique (a HIDDEN rule only a duplicate reveals).
      const uniqField = inputNames.find((n) => /email|slug|username|handle/i.test(n)) || inputNames.find((n) => /name/i.test(n));
      if (uniqField) {
        const mk = () => ({ ...validBody(inputNames, entity, enums), [uniqField]: "mockingbird-uniq-probe@example.com".slice(0, /email/i.test(uniqField) ? 99 : 24) });
        steps.push({ name: `${col}:discover-unique-seed`, method: "POST", path: col, body: mk(), mutates: true, discover: { kind: "unique-seed", field: uniqField } });
        steps.push({ name: `${col}:discover-unique-dup`, method: "POST", path: col, body: mk(), mutates: true, discover: { kind: "unique", field: uniqField } });
      }
      // computed-field probe: a create with a DISTINCTIVE name (spaces/case/digits/punct) so a
      // server-derived field (slug=slugify(name), …) is detectable by input→output correlation.
      const nameField = inputNames.find((n) => /name|title/i.test(n));
      if (nameField) {
        const b = validBody(inputNames, entity, enums);
        b[nameField] = "Compute Probe 42 Xy!";
        const em = inputNames.find((n) => /email/i.test(n));
        if (em) b[em] = "compute-probe@example.com";
        steps.push({ name: `${col}:discover-computed`, method: "POST", path: col, body: b, mutates: true, discover: { kind: "computed" } });
      }
    }
  }
  return steps;
}
