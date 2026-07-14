// Read the DISCOVERY probe results into a concrete map of the backend's input contract, and a
// coverage ledger. Each discovery step carries a `discover` tag (kind + field); its response
// tells us the rule: a 422 naming the field on an omit-probe ⇒ required; a 422 on an
// out-of-domain enum value ⇒ enum-constrained; a 422 on a bad reference ⇒ foreign key; a 422 on
// a duplicate ⇒ a uniqueness rule (often a HIDDEN one only a duplicate reveals). This is the
// engine that moves backend behavior from Tier-3 (hidden) → Tier-1 (observed-and-reproduced).

function errorFieldsOf(body) {
  if (!body || typeof body !== "object") return [];
  const map = body.errors || body.error || body;
  return map && typeof map === "object" && !Array.isArray(map) ? Object.keys(map) : [];
}

// Transform library for computed-field detection. A derived output field is explained when one
// of these applied to an input field reproduces it across ALL create observations.
export const TRANSFORMS = {
  slugify: (s) => String(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""),
  lower: (s) => String(s).toLowerCase(),
  upper: (s) => String(s).toUpperCase(),
  trim: (s) => String(s).trim(),
};

// The honest run summary: a conformance score over its COVERAGE, with a NAMED Tier-3 residue —
// the surface we could not observe or reproduce. The score is never presented bare.
export function summarizeRun(suite, conformance) {
  const steps = suite.steps || [];
  const d = suite.discovered || { required: [], optional: [], enums: {}, foreignKeys: [], unique: [] };
  const invariants = suite.invariants || [];
  const mutationsExercised = steps.some((s) => s.mutates);

  const coverage = {
    endpointsProbed: new Set(steps.map((s) => `${s.method} ${(s.path || "").split("?")[0].replace(/\/\d+(\/|$)/g, "/:id$1")}`)).size,
    requiredFields: d.required.length,
    optionalFields: d.optional.length,
    enumsMapped: Object.keys(d.enums || {}).length,
    foreignKeys: (d.foreignKeys || []).length,
    uniqueRules: (d.unique || []).length,
    invariantsVerified: invariants.length,
    mutationsExercised,
  };

  // Tier-3: what we KNOW we didn't crack.
  const tier3 = [];
  if (!mutationsExercised) tier3.push("write semantics (create/update/delete) — not probed (read-only run)");
  // output fields present on a create that we could NOT explain as a function of inputs (timestamps, opaque ids)
  const computedFields = new Set(invariants.filter((i) => i.kind === "computed-field").map((i) => i.field));
  const create = steps.find((s) => /create-valid/.test(s.name) && s.response && s.response.body && typeof s.response.body === "object");
  if (create) {
    const inKeys = new Set(Object.keys((create.request && create.request.body) || {}));
    for (const f of Object.keys(create.response.body)) {
      if (f === "id" || inKeys.has(f) || computedFields.has(f)) continue;
      tier3.push(`server-derived field \`${f}\` — value not confirmable from inputs (e.g. a timestamp/opaque id)`);
    }
  }
  if (steps.some((s) => s.response && (s.response.status === 401 || s.response.status === 403))) tier3.push("auth-gated operations observed but their authorization rule is not reproduced");

  const summary = `${Math.round(conformance * 100)}% conformant over an observed coverage of ${coverage.endpointsProbed} endpoints / ${coverage.requiredFields + coverage.enumsMapped + coverage.foreignKeys + coverage.uniqueRules} verified rules; Tier-3 residue: ${tier3.length ? tier3.map((t) => t.split(" —")[0].split(" (")[0]).join("; ") : "(none observed)"}`;
  return { conformance, coverage, tier3, summary };
}

// Detect server-DERIVED output fields (not in the input, a deterministic function of an input).
// Returns [{ field, from, transform }]. Fields we can't explain (timestamps, server ids) are
// deliberately NOT reported — they stay Tier-3 (named later, never faked).
export function detectComputedFields(steps) {
  const pairs = (steps || [])
    .filter((s) => /create-valid|discover-unique-seed|discover-computed/.test(s.name || "") && s.response && s.response.status >= 200 && s.response.status < 300 && s.request && s.request.body && typeof s.request.body === "object" && s.response.body && typeof s.response.body === "object")
    .map((s) => ({ in: s.request.body, out: s.response.body }));
  if (!pairs.length) return [];
  const inputKeys = new Set();
  const outputKeys = new Set();
  pairs.forEach((p) => { Object.keys(p.in).forEach((k) => inputKeys.add(k)); Object.keys(p.out).forEach((k) => outputKeys.add(k)); });

  const out = [];
  const claimed = new Set();
  for (const f of outputKeys) {
    if (inputKeys.has(f) || f === "id" || claimed.has(f)) continue; // echoed input or server id
    for (const from of inputKeys) {
      for (const [tname, tfn] of Object.entries(TRANSFORMS)) {
        const explains = pairs.every((p) => p.in[from] !== undefined && p.out[f] !== undefined && String(p.out[f]) === String(tfn(p.in[from])));
        if (explains && pairs.some((p) => String(p.out[f]) !== String(p.in[from]))) {
          out.push({ field: f, from, transform: tname });
          claimed.add(f);
          break;
        }
      }
      if (claimed.has(f)) break;
    }
  }
  return out;
}

const resourceOf = (step) => (step.name && step.name.includes(":") ? step.name.split(":")[0] : "");

// analyze the single-field/state/conditional discovery steps for ONE resource
function analyzeOne(steps) {
  const d = { required: [], optional: [], enums: {}, foreignKeys: [], unique: [], transitions: {}, conditionals: [] };
  const requiredSet = new Set();
  for (const s of steps) {
    const dk = s.discover; if (!dk) continue;
    const status = s.response ? s.response.status : 0;
    const is422 = status === 422;
    const errFields = errorFieldsOf(s.response && s.response.body);
    if (dk.kind === "required") {
      if (is422 && errFields.includes(dk.field)) { d.required.push(dk.field); requiredSet.add(dk.field); } else d.optional.push(dk.field);
    } else if (dk.kind === "enum" && is422) { d.enums[dk.field] = dk.domain || []; }
    else if (dk.kind === "fk" && is422 && errFields.includes(dk.field)) { if (!d.foreignKeys.includes(dk.field)) d.foreignKeys.push(dk.field); }
    else if (dk.kind === "unique" && is422 && errFields.includes(dk.field)) { if (!d.unique.includes(dk.field)) d.unique.push(dk.field); }
    else if (dk.kind === "transition") {
      const allowed = status >= 200 && status < 300;
      const m = (d.transitions[dk.field] ||= { allowed: {} });
      (m.allowed[dk.from] ||= []);
      if (allowed && !m.allowed[dk.from].includes(dk.to)) m.allowed[dk.from].push(dk.to);
    }
  }
  for (const s of steps) {
    const dk = s.discover; if (!dk || dk.kind !== "conditional" || requiredSet.has(dk.field)) continue;
    const is422 = s.response && s.response.status === 422;
    if (is422 && errorFieldsOf(s.response && s.response.body).includes(dk.field)) d.conditionals.push({ field: dk.field, whenField: dk.whenField, equals: dk.equals });
  }
  return d;
}

export function analyzeProbeResults(steps) {
  // group discovery steps by their resource (the `col` prefix in the step name), so a multi-entity
  // app recovers a SEPARATE rule set per resource. The flat `discovered` is the union (single-
  // entity back-compat); `discovered.byResource` keys the per-resource rules the compiler needs.
  const byResource = {};
  const groups = new Map();
  for (const s of steps) { if (!s.discover || s.discover.kind === "side-effect") continue; const r = resourceOf(s); (groups.get(r) || groups.set(r, []).get(r)).push(s); }
  for (const [r, gsteps] of groups) byResource[r] = analyzeOne(gsteps);

  // side-effects (cross-resource cascade): a discover-sideeffect GET on the child returning 404
  // after the parent delete means deleting the parent cascades. Attribute to the PARENT resource.
  const sideEffects = [];
  for (const s of steps) {
    const dk = s.discover; if (!dk || dk.kind !== "side-effect") continue;
    // only a real cascade: the child must have been CREATED (its se-child step 2xx) AND then be
    // GONE (404) after the parent delete. Guards against a false positive where the child was
    // never created (a failed seed 404s too, but that's not a cascade).
    const suffix = s.name.split("discover-sideeffect-")[1];
    const childStep = steps.find((x) => x.name.endsWith("se-child-" + suffix));
    const childCreated = childStep && childStep.response && childStep.response.status >= 200 && childStep.response.status < 300;
    const gone = s.response && s.response.status === 404;
    if (childCreated && gone) sideEffects.push({ on: dk.on, parent: dk.parent, child: dk.child, via: dk.via });
  }

  // RBAC: a (role, op, resource) is ALLOWED iff its probe returned 2xx (denied = 401/403).
  const rbac = { matrix: {} };
  for (const s of steps) {
    const dk = s.discover; if (!dk || dk.kind !== "rbac") continue;
    const status = s.response ? s.response.status : 0;
    const allowed = status >= 200 && status < 300;
    (((rbac.matrix[dk.role] ||= {})[dk.resource] ||= {}))[dk.op] = allowed;
  }
  const hasRbac = Object.keys(rbac.matrix).length > 0;

  // AGGREGATE rollups: a parent OUTPUT field whose value grew by exactly 2 after adding 2 children
  // is count(children) (create-N-children → read-parent-rollup). Attributed to the parent resource.
  const aggregates = [];
  for (const s of steps) {
    const dk = s.discover; if (!dk || dk.kind !== "aggregate") continue;
    const suffix = s.name.split("agg-read2-")[1];
    const read0 = steps.find((x) => x.name.endsWith("agg-read0-" + suffix));
    const before = (read0 && read0.response && read0.response.body) || {}, after = (s.response && s.response.body) || {};
    for (const k of Object.keys(after)) if (typeof after[k] === "number" && typeof before[k] === "number" && after[k] - before[k] === 2) aggregates.push({ resource: dk.parent, field: k, fn: "count", child: dk.child, via: dk.via });
  }

  // QUERY SEMANTICS (per resource): pagination honored if ?limit=2 returned ≤2 while the full list
  // has >2; sort honored if the asc/desc probes are genuinely ordered by the field (and differ).
  const arrOf = (b) => (b && typeof b === "object" ? Object.values(b).find(Array.isArray) || [] : Array.isArray(b) ? b : []);
  const query = {};
  const cols = new Set(steps.filter((s) => s.discover && (s.discover.kind === "paginate" || s.discover.kind === "sort")).map((s) => resourceOf(s)));
  for (const col of cols) {
    const q = {};
    const listStep = steps.find((s) => s.name === `${col}:list`);
    const pageLimit = steps.find((s) => s.name === `${col}:page-limit`);
    if (listStep && pageLimit) {
      const full = arrOf(listStep.response && listStep.response.body).length;
      const paged = arrOf(pageLimit.response && pageLimit.response.body).length;
      if (full > 2 && paged <= 2 && paged < full) q.paginate = { limitParam: pageLimit.discover.limitParam, offsetParam: pageLimit.discover.offsetParam };
    }
    const sAsc = steps.find((s) => s.name === `${col}:sort-asc`), sDesc = steps.find((s) => s.name === `${col}:sort-desc`);
    if (sAsc && sDesc && sAsc.discover) {
      const f = sAsc.discover.field, a = arrOf(sAsc.response && sAsc.response.body), d = arrOf(sDesc.response && sDesc.response.body);
      const ordered = (arr, dir) => arr.every((x, i) => i === 0 || (dir === "asc" ? x[f] >= arr[i - 1][f] : x[f] <= arr[i - 1][f]));
      if (a.length > 1 && ordered(a, "asc") && ordered(d, "desc") && String(a[0][f]) !== String(d[0][f])) q.sort = { param: sAsc.discover.param, orderParam: sAsc.discover.orderParam, fields: [f] };
    }
    if (Object.keys(q).length) query[col] = q;
  }

  // flat union (back-compat)
  const discovered = { required: [], optional: [], enums: {}, foreignKeys: [], unique: [], transitions: {}, conditionals: [], byResource, sideEffects, aggregates, ...(hasRbac ? { rbac } : {}), ...(Object.keys(query).length ? { query } : {}) };
  for (const r of Object.keys(byResource)) {
    const d = byResource[r];
    for (const k of ["required", "optional", "foreignKeys", "unique"]) for (const x of d[k]) if (!discovered[k].includes(x)) discovered[k].push(x);
    Object.assign(discovered.enums, d.enums);
    Object.assign(discovered.transitions, d.transitions);
    for (const c of d.conditionals) discovered.conditionals.push(c);
  }
  const coverage = {
    requiredFieldsKnown: discovered.required.length + discovered.optional.length,
    requiredFields: discovered.required.length,
    enumsMapped: Object.keys(discovered.enums).length,
    foreignKeysFound: discovered.foreignKeys.length,
    uniqueRulesFound: discovered.unique.length,
    transitionsMapped: Object.keys(discovered.transitions).length,
    conditionalsFound: discovered.conditionals.length,
    resources: Object.keys(byResource).length,
    sideEffectsFound: sideEffects.length,
    rolesMapped: hasRbac ? Object.keys(rbac.matrix).length : 0,
  };
  return { discovered, coverage };
}
