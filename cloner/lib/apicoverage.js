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
