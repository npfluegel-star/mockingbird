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

// A valid request body from an entity's fields (omit server-allocated id/timestamps).
function validBody(entity, enums) {
  const body = {};
  for (const f of entity.fields || []) {
    const v = valueFor(f, enums);
    if (v !== undefined) body[f.name] = v;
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

    // ---- CRUD lifecycle (mutating) ----
    if (isRest) {
      const body = validBody(entity, enums);
      steps.push({ name: `${col}:create-valid`, method: "POST", path: col, body, mutates: true, capture: { newId: "id" }, expectStatus: 201 });
      steps.push({ name: `${col}:read-created`, method: "GET", path: `${col}/{newId}`, mutates: false, expectStatus: 200 });
      if (has("PUT", true)) {
        const upd = { ...body, ...(body.name !== undefined ? { name: "Probe Updated" } : {}) };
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
      const badEmailField = (entity.fields || []).find((f) => /email/i.test(f.name));
      if (badEmailField) {
        const bad = validBody(entity, enums);
        bad[badEmailField.name] = "not-an-email";
        steps.push({ name: `${col}:create-bad-email`, method: "POST", path: col, body: bad, mutates: true, expectStatus: 422 });
      }
      steps.push({ name: `${col}:malformed-body`, method: "POST", path: col, body: "}{ not json", mutates: true, expectStatus: 400 });
    }
  }
  return steps;
}
