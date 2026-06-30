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

export function analyzeProbeResults(steps) {
  const discovered = { required: [], optional: [], enums: {}, foreignKeys: [], unique: [] };
  for (const s of steps) {
    const d = s.discover;
    if (!d) continue;
    const status = s.response ? s.response.status : 0;
    const is422 = status === 422;
    const errFields = errorFieldsOf(s.response && s.response.body);
    if (d.kind === "required") {
      (is422 && errFields.includes(d.field) ? discovered.required : discovered.optional).push(d.field);
    } else if (d.kind === "enum" && is422) {
      discovered.enums[d.field] = d.domain || [];
    } else if (d.kind === "fk" && is422 && errFields.includes(d.field)) {
      if (!discovered.foreignKeys.includes(d.field)) discovered.foreignKeys.push(d.field);
    } else if (d.kind === "unique" && is422 && errFields.includes(d.field)) {
      if (!discovered.unique.includes(d.field)) discovered.unique.push(d.field);
    }
  }
  const coverage = {
    requiredFieldsKnown: discovered.required.length + discovered.optional.length,
    requiredFields: discovered.required.length,
    enumsMapped: Object.keys(discovered.enums).length,
    foreignKeysFound: discovered.foreignKeys.length,
    uniqueRulesFound: discovered.unique.length,
  };
  return { discovered, coverage };
}
