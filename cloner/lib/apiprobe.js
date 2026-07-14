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

// Match a recovered dataModel entity to a collection path (multi-entity apps). Prefer an entity
// whose `sources` reference the collection's endpoints; else match its name to the path segment.
function entityForCollection(col, dataModel) {
  const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
  const seg = col.split("/").filter(Boolean).pop() || "";
  const singularSeg = seg.replace(/ies$/, "y").replace(/s$/, "");
  return (dataModel || []).find((e) => (e.sources || []).some((src) => typeof src === "string" && stripId((src.split(" ")[1] || "").replace(/[?#].*/, "")) === col))
    || (dataModel || []).find((e) => norm(e.name) === norm(seg) || norm(e.name) === norm(singularSeg))
    || null;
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

export function buildApiProbePlan(spec, { allowMutations = true, roles = [] } = {}) {
  const contract = spec.apiContract || [];
  const dataModel = spec.dataModel || [];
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
    const entity = entityForCollection(col, dataModel) || { fields: [] }; // per-collection (multi-entity)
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
      // QUERY-SEMANTICS probes (read-only): pagination + sort — graded via invariants (a paged/
      // sorted list has the SAME shape, so the shape layer can't see it; the invariants check the
      // actual counts/ordering).
      steps.push({ name: `${col}:page-limit`, method: "GET", path: `${col}?limit=2`, mutates: false, discover: { kind: "paginate", limitParam: "limit", offsetParam: "offset" } });
      steps.push({ name: `${col}:page-offset`, method: "GET", path: `${col}?limit=2&offset=2`, mutates: false, discover: { kind: "paginate-offset", limitParam: "limit", offsetParam: "offset" } });
      const entityQ = entityForCollection(col, dataModel) || { fields: [] };
      const sortField = (entityQ.fields || []).map((f) => f.name).find((n) => !/^id$|_?at$/i.test(n));
      if (sortField) {
        steps.push({ name: `${col}:sort-asc`, method: "GET", path: `${col}?sort=${sortField}&order=asc`, mutates: false, discover: { kind: "sort", field: sortField, param: "sort", orderParam: "order" } });
        steps.push({ name: `${col}:sort-desc`, method: "GET", path: `${col}?sort=${sortField}&order=desc`, mutates: false, discover: { kind: "sort", field: sortField, param: "sort", orderParam: "order" } });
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

      // ---- STATE-TRANSITION probes (workflows): status enums aren't a flat domain — the legal
      // NEXT states depend on the CURRENT state. For each status-like enum field, create a fresh
      // row in each `from` state, then PUT status=`to`; the recorded 2xx/422 maps the transition
      // matrix. A unique capture var per pair keeps the rows independent.
      const uniqEm = inputNames.find((n) => /email/i.test(n));
      let emN = 0;
      const withUniqEmail = (b) => { if (uniqEm) b[uniqEm] = `tprobe-${emN++}@example.com`; return b; };
      if (has("PUT", true)) {
        for (const sf of Object.keys(enums)) {
          if (!/status|state|phase|stage/i.test(sf) || !inputNames.includes(sf)) continue;
          const domain = Object.keys(enums[sf]);
          for (const from of domain) for (const to of domain) {
            if (from === to) continue;
            const v = `${from}_${to}`.replace(/[^A-Za-z0-9]/g, "");
            const seed = withUniqEmail(validBody(inputNames, entity, enums)); seed[sf] = from;
            // fill any reason/note-like field so a CONDITIONAL rule (e.g. archivedReason-when-Archived)
            // can't 422 the transition PUT — this isolates the state-machine rule from cross-field rules.
            const extra = {};
            for (const n of inputNames) if (/reason|note|comment|detail|memo/i.test(n)) extra[n] = valueFor({ name: n, type: "string" }, enums);
            steps.push({ name: `${col}:tstate-seed-${v}`, method: "POST", path: col, body: { ...seed, ...extra }, mutates: true, capture: { [`ts_${v}`]: "id" } });
            steps.push({ name: `${col}:discover-transition-${v}`, method: "PUT", path: `${col}/{ts_${v}}`, body: { [sf]: to, ...extra }, mutates: true, discover: { kind: "transition", field: sf, from, to } });
          }
        }
      }

      // ---- CONDITIONAL / cross-field validation: a field Y required only WHEN field X = v. For
      // each enum field X and domain value v, POST a valid body with X=v but Y omitted; a 422
      // naming Y (when Y is NOT unconditionally required — cross-referenced by the analyzer against
      // discover-required-Y) reveals a conditional rule.
      for (const xf of Object.keys(enums)) {
        if (!inputNames.includes(xf)) continue;
        for (const v of Object.keys(enums[xf])) {
          for (const yf of inputNames) {
            if (yf === xf || /(^|_)id$|[a-z]Id$/.test(yf)) continue;
            const b = withUniqEmail(validBody(inputNames, entity, enums)); b[xf] = v; delete b[yf];
            steps.push({ name: `${col}:discover-conditional-${yf}-when-${xf}-${v}`.replace(/[^A-Za-z0-9:/_-]/g, ""), method: "POST", path: col, body: b, mutates: true, discover: { kind: "conditional", field: yf, whenField: xf, equals: v } });
          }
        }
      }
    }
  }

  // ---- CROSS-RESOURCE SIDE-EFFECT probes (cascades): for a child collection C with a `<parent>Id`
  // field referencing a parent collection P, create P + a child, delete P, then read the child — a
  // 404 reveals a delete-cascade side-effect that a faithful backend must reproduce. ----
  if (allowMutations) {
    let seN = 0;
    const uniqEmails = (body) => { for (const k of Object.keys(body)) if (/email/i.test(k)) body[k] = `separent-${seN}@example.com`; seN++; return body; };
    const cols = [...byCollection.keys()];
    const supports = (col, m, item = false) => byCollection.get(col).some((e) => e.method === m && idParam(e.path) === item);
    const postEpOf = (col) => byCollection.get(col).find((e) => e.method === "POST" && !idParam(e.path));
    const parentColFor = (fk) => { const base = fk.replace(/Id$|_id$/i, "").toLowerCase(); return cols.find((k) => { const s = k.split("/").filter(Boolean).pop().toLowerCase(); return s === base || s === base + "s" || s.replace(/s$/, "") === base; }); };
    for (const ccol of cols) {
      if (!supports(ccol, "POST")) continue;
      const centity = entityForCollection(ccol, dataModel) || { fields: [] };
      const cInputs = inputFieldNames(postEpOf(ccol), centity);
      const cenums = (seedCols.find((c) => c.path === ccol) || {}).fieldDistributions || {};
      for (const fk of cInputs) {
        if (fk === "id" || !/(^|_)id$|[a-z]Id$/.test(fk)) continue;
        const pcol = parentColFor(fk);
        if (!pcol || pcol === ccol || !(supports(pcol, "POST") && supports(pcol, "DELETE", true))) continue;
        const pentity = entityForCollection(pcol, dataModel) || { fields: [] };
        const penums = (seedCols.find((c) => c.path === pcol) || {}).fieldDistributions || {};
        const v = `${pcol}_${ccol}_${fk}`.replace(/[^A-Za-z0-9]/g, "");
        const pbody = uniqEmails(validBody(inputFieldNames(postEpOf(pcol), pentity), pentity, penums)); // unique email so the parent create can't collide with earlier probes
        const cbody = uniqEmails(validBody(cInputs, centity, cenums)); cbody[fk] = `{sep_${v}}`; // reference the captured parent id
        steps.push({ name: `${pcol}:se-parent-${v}`, method: "POST", path: pcol, body: pbody, mutates: true, capture: { [`sep_${v}`]: "id" } });
        steps.push({ name: `${ccol}:se-child-${v}`, method: "POST", path: ccol, body: cbody, mutates: true, capture: { [`sec_${v}`]: "id" } });
        steps.push({ name: `${pcol}:se-del-parent-${v}`, method: "DELETE", path: `${pcol}/{sep_${v}}`, mutates: true });
        steps.push({ name: `${ccol}:discover-sideeffect-${v}`, method: "GET", path: `${ccol}/{sec_${v}}`, mutates: false, discover: { kind: "side-effect", on: "delete", parent: pcol, child: ccol, via: fk } });

        // AGGREGATE rollup: create a fresh parent, read it (baseline), add 2 children, re-read — a
        // parent OUTPUT field that grew by exactly 2 is count(children).
        const av = `ag_${v}`;
        steps.push({ name: `${pcol}:agg-parent-${v}`, method: "POST", path: pcol, body: uniqEmails(validBody(inputFieldNames(postEpOf(pcol), pentity), pentity, penums)), mutates: true, capture: { [av]: "id" } });
        steps.push({ name: `${pcol}:agg-read0-${v}`, method: "GET", path: `${pcol}/{${av}}`, mutates: false });
        const childBody = () => { const b = uniqEmails(validBody(cInputs, centity, cenums)); b[fk] = `{${av}}`; return b; };
        steps.push({ name: `${ccol}:agg-child1-${v}`, method: "POST", path: ccol, body: childBody(), mutates: true });
        steps.push({ name: `${ccol}:agg-child2-${v}`, method: "POST", path: ccol, body: childBody(), mutates: true });
        steps.push({ name: `${pcol}:agg-read2-${v}`, method: "GET", path: `${pcol}/{${av}}`, mutates: false, discover: { kind: "aggregate", parent: pcol, child: ccol, via: fk } });
      }
    }
  }

  // ---- RBAC probes: replay each operation under each ROLE identity, recording allowed (2xx) vs
  // denied (401/403). Setup rows are created with the BASE auth (the privileged session) so an
  // update/delete permission can be tested even for a role that can't create. ----
  if (allowMutations && roles.length) {
    for (const [col, eps] of byCollection) {
      const has = (m, item) => eps.some((e) => e.method === m && idParam(e.path) === item);
      const entity = entityForCollection(col, dataModel) || { fields: [] };
      const enums = (seedCols.find((c) => c.path === col) || {}).fieldDistributions || {};
      const inputNames = inputFieldNames(eps.find((e) => e.method === "POST" && !idParam(e.path)), entity);
      let rn = 0; const uniq = (b) => { for (const k of Object.keys(b)) if (/email/i.test(k)) b[k] = `rbac-${col.replace(/\W/g, "")}-${rn}@example.com`; rn++; return b; };
      for (const role of roles) {
        if (has("GET", false)) steps.push({ name: `${col}:rbac-read-${role}`, method: "GET", path: col, mutates: false, identity: role, discover: { kind: "rbac", op: "read", resource: col, role } });
        if (has("POST", false)) steps.push({ name: `${col}:rbac-create-${role}`, method: "POST", path: col, body: uniq(validBody(inputNames, entity, enums)), mutates: true, identity: role, discover: { kind: "rbac", op: "create", resource: col, role } });
        if (has("PUT", true) || has("DELETE", true)) {
          steps.push({ name: `${col}:rbac-setup-${role}`, method: "POST", path: col, body: uniq(validBody(inputNames, entity, enums)), mutates: true, identity: roles[0], capture: { [`rbacrow_${role}`]: "id" } }); // privileged role (convention: first) creates the row to test update/delete perms on
          if (has("PUT", true)) steps.push({ name: `${col}:rbac-update-${role}`, method: "PUT", path: `${col}/{rbacrow_${role}}`, body: uniq(validBody(inputNames, entity, enums)), mutates: true, identity: role, discover: { kind: "rbac", op: "update", resource: col, role } });
          if (has("DELETE", true)) steps.push({ name: `${col}:rbac-delete-${role}`, method: "DELETE", path: `${col}/{rbacrow_${role}}`, mutates: true, identity: role, discover: { kind: "rbac", op: "delete", resource: col, role } });
        }
      }
    }
  }
  return steps;
}
