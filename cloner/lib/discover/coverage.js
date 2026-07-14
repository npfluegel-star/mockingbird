// PROBE-COVERAGE INSTRUMENT. Discovery certifies "green" (ruleResidual=0 & contentGaps=[]) only over the
// input REGIONS the generator actually EXERCISED. A behavior triggered ONLY by an un-probed region — an
// empty string, a non-numeric value in a number field, an out-of-enum value, a duplicate array item, or a
// pair of fields never varied independently — is invisible to the differential → a SILENT false-green.
// Every false-green in batches 4-11 was this shape. This module MEASURES what was sent (pure analysis of the
// trace bodies — no new probes, no HTTP) and names the known-risky regions left untested, so a green can
// report "reproduced over {tested}; UNTESTED: {…}" instead of implying "fully reproduced".
//
// It does NOT change the verdict (ruleResidual/contentGaps are untouched) — it's an honest coverage lens
// layered on top. A named coverage gap says "I did not test X", never "X is broken".

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

// SYSTEMIC regions = input regions the probe battery NEVER exercises for ANY resource (a known, constant
// blind spot of the tool — empty/whitespace strings, wrong-typed values, empty arrays). A gap here is a
// documented tool limitation, not something wrong with THIS oracle. Every OTHER missing region is HIGH
// severity: a probe that normally fires (sweep sends negatives/zero, enum-input sends out-of-enum, omit
// omits optionals, normalize sends a dup array, decorrelated bools send both values) did NOT fire here —
// an abnormal per-oracle coverage failure worth investigating. Lockstep correlation is always HIGH.
const SYSTEMIC = new Set(["empty", "whitespace-only", "non-string-type", "non-numeric-type", "non-boolean-type", "empty-array",
  // TAXONOMY EXTENSION (batches 12-15 false-green dimensions, all universal probe-battery blind spots →
  // systemic, so they NAME the cause in coverageGaps without polluting the actionable highRiskGaps list):
  "oversize", "date-variation", "PUT-method", "PATCH-method", "DELETE-method", "multi-field-omission", "omission-under-extreme"]);
// Email + secret fields are DELIBERATELY excluded from the mangle/omit probe families (generate.js: they'd
// break auth coupling / min-length lives elsewhere). So long/mixed-case/omitted being untested on THOSE
// fields is a uniform tool POLICY (systemic), not an abnormal per-oracle failure — else the actionable HIGH
// list is polluted with non-actionable policy exclusions.
const POLICY_EXCLUDED = (f) => !!f && (f.type === "email" || /email/i.test(f.name || "") || /password|passwd|secret|token|confirm/i.test(f.name || ""));
const POLICY_REGIONS = new Set(["long", "mixed-case", "whitespace-only", "omitted", "empty"]);
export const gapSeverity = (region, f) => (SYSTEMIC.has(region) || (POLICY_EXCLUDED(f) && POLICY_REGIONS.has(region))) ? "systemic" : "high";

// Per-field known-risky regions, keyed by inferred kind. Each entry: [region, wasExercised(vals)].
function regionsFor(kind, f, vals) {
  const nums = vals.filter(isNum);
  const strs = vals.filter((v) => typeof v === "string");
  switch (kind) {
    case "enum": return [
      ["all-enum-members", () => { const s = new Set(vals.map(String)); return f.enum.every((e) => s.has(String(e))); }],
      ["out-of-enum", () => vals.some((v) => !f.enum.map(String).includes(String(v)))],
    ];
    case "number": return [
      ["negative", () => nums.some((n) => n < 0)],
      ["zero", () => nums.some((n) => n === 0)],
      ["fractional", () => nums.some((n) => !Number.isInteger(n))],
      ["large", () => nums.some((n) => Math.abs(n) >= 1000)],
      ["non-numeric-type", () => vals.some((v) => v != null && !isNum(v))], // string→number coercion is invisible unless a non-number is sent
    ];
    case "boolean": return [
      ["both-values", () => { const s = new Set(vals.map((v) => v === true)); return s.has(true) && s.has(false); }],
      ["non-boolean-type", () => vals.some((v) => v != null && typeof v !== "boolean")], // "yes"/"1" coercion
    ];
    case "array": return [
      ["empty-array", () => vals.some((v) => Array.isArray(v) && v.length === 0)],
      ["duplicate-items", () => vals.some((v) => Array.isArray(v) && new Set(v.map((x) => JSON.stringify(x))).size < v.length)],
      ["oversize", () => vals.some((v) => Array.isArray(v) && v.length > 5)], // batch14 array-truncate/maxItems: arrays never exceed ~4 elems → length rules invisible
    ];
    case "date": return [
      // batch14 date-derived: freshValid freshens dates into non-date garbage ("v-tok"), so the field varies
      // but never with REAL dates spanning a comparison boundary. Count only actual date-shaped values → the
      // sample stays the sole real date ⇒ gap. (A cross-field date-pair oracle DOES send real dates → tested.)
      ["date-variation", () => new Set(vals.filter((v) => /^\d{4}-\d\d-\d\d/.test(String(v))).map(String)).size >= 2],
    ];
    case "string": return [
      ["empty", () => strs.some((s) => s === "")],
      ["whitespace-only", () => strs.some((s) => s.length > 0 && s.trim() === "")],
      ["long", () => strs.some((s) => s.length >= 100)],
      ["mixed-case", () => strs.some((s) => s !== s.toLowerCase() && s !== s.toUpperCase())],
      ["non-string-type", () => vals.some((v) => v != null && typeof v !== "string")],
    ];
    default: return [];
  }
}

function kindOf(f, sampleVal) {
  const typ = String(f.type || "");
  if (f.enum?.length) return "enum";
  if (/int|number|float|decimal/.test(typ) || isNum(sampleVal)) return "number";
  if (/bool/.test(typ) || typeof sampleVal === "boolean") return "boolean";
  if (/array/.test(typ) || Array.isArray(sampleVal)) return "array";
  if (/^\d{4}-\d\d-\d\d/.test(String(sampleVal ?? ""))) return "date"; // date-shaped strings excluded (regions N/A)
  if (typ === "string" || typeof sampleVal === "string") return "string";
  return "other";
}

export function probeCoverage(traces, resource) {
  const posts = (traces || []).filter((t) => t.step?.method === "POST" && t.step?.body && typeof t.step.body === "object" && !Array.isArray(t.step.body));
  const fields = resource.fields || [];
  const sample = resource.validSample || {};
  const sentOf = (name) => posts.map((t) => t.step.body[name]);
  const presentOf = (name) => sentOf(name).filter((v) => v !== undefined);

  const fieldReport = {}, gaps = [];
  for (const f of fields) {
    const name = f.name, vals = presentOf(name), kind = kindOf(f, sample[name]);
    // Only CLIENT-SENT fields have input regions. A field never present in any POST body is server-set /
    // computed / derived (e.g. a fullName concat, a derived slug, a forced status) — "untested input region"
    // is meaningless for it (the client can't send a long/empty/wrong-typed value to a field it never sends).
    if (!vals.length) { fieldReport[name] = { kind, clientSent: false, tested: [], missing: [] }; continue; }
    const tested = [], missing = [];
    for (const [region, fn] of regionsFor(kind, f, vals)) (fn() ? tested : missing).push(region);
    if (!f.required && sentOf(name).some((v) => v === undefined)) tested.push("omitted");
    else if (!f.required) missing.push("omitted");
    fieldReport[name] = { kind, tested, missing };
    for (const region of missing) gaps.push({ field: name, region, severity: gapSeverity(region, f) });
  }

  // LOCKSTEP CORRELATION — two VARYING fields whose sent values form a perfect bijection (one is a
  // deterministic function of the other across every row) means the probe NEVER breaks their pairing, so any
  // target rule relating them is untestable. This was the inverse-boolean false-green (disabled always ==
  // !enabled in the SENT bodies → looked honored). Reported so a hidden cross-field rule surfaces as a gap.
  const correlatedPairs = [];
  const varying = fields.map((f) => f.name).filter((n) => new Set(presentOf(n).map(String)).size >= 2);
  for (let i = 0; i < varying.length; i++) for (let j = i + 1; j < varying.length; j++) {
    const a = varying[i], b = varying[j];
    const rows = posts.map((t) => [t.step.body[a], t.step.body[b]]).filter(([x, y]) => x !== undefined && y !== undefined);
    if (rows.length < 3) continue;
    const fwd = new Map(), bwd = new Map(); let bijective = true;
    for (const [x, y] of rows) { const kx = String(x), ky = String(y); if ((fwd.has(kx) && fwd.get(kx) !== ky) || (bwd.has(ky) && bwd.get(ky) !== kx)) { bijective = false; break; } fwd.set(kx, ky); bwd.set(ky, kx); }
    // Only flag a LOW-CARDINALITY bijection that REPEATS. The genuine threat (the inverse-boolean bug:
    // disabled always == !enabled) is two CATEGORICAL fields moved in lockstep — few distinct values, each
    // recurring, pairing never broken. Two free-text fields are trivially bijective (each value appears once)
    // and can't hide a categorical rule; a single incidental repeat (the duplicate-family row) must not sneak
    // them past, so gate on a small absolute domain (<=4: booleans/small enums) AND real repetition (<rows).
    if (bijective && fwd.size >= 2 && fwd.size <= 4 && fwd.size < rows.length) { correlatedPairs.push({ fields: [a, b] }); gaps.push({ field: `${a}+${b}`, region: "lockstep-correlated", severity: "high" }); }
  }

  // RESOURCE-LEVEL coverage (batches 12-15 dimensions the per-field lens can't see). All systemic (universal
  // probe-battery blind spots) — they NAME the cause of the recurring false-greens in coverageGaps.
  // (a) METHOD coverage — a mutating method never exercised (PATCH is never probed → partial-update rules
  //     invisible; batch 12/14). PUT/DELETE usually appear (update/delete families) so only truly-absent ones flag.
  const methods = new Set((traces || []).map((t) => t.step?.method).filter(Boolean));
  for (const m of ["PUT", "PATCH", "DELETE"]) if (!methods.has(m)) gaps.push({ field: "__method__", region: `${m}-method`, severity: "systemic" });
  // (b) COMBINATORIAL-omission — the omit family drops ONE optional at a time, never a combination, so rules
  //     over field GROUPS (at-least-one-of, XOR, both-absent default) are invisible (batches 12/13/15).
  // include email in the group (an at-least-one-of is often phone-OR-EMAIL); only hard secrets are excluded — matches discoverAtLeastOneOf's candidate set.
  const optionals = fields.filter((f) => !f.required && f.name in sample && !/password|passwd|secret|token|confirm/i.test(f.name)).map((f) => f.name);
  if (optionals.length >= 2) {
    const maxOmit = Math.max(0, ...posts.map((t) => optionals.filter((n) => t.step.body[n] === undefined).length));
    if (maxOmit < 2) gaps.push({ field: "__combinatorial__", region: "multi-field-omission", severity: "systemic" });
  }
  // (c) OMISSION-UNDER-EXTREME — a conditional field was only ever omitted while numerics sat at baseline, so
  //     a rule keyed on a numeric THRESHOLD/range (code required when amount>1000) never fires (batches 14/15).
  const numFields = fields.filter((f) => kindOf(f, sample[f.name]) === "number").map((f) => f.name);
  const omitTraces = posts.filter((t) => optionals.some((n) => t.step.body[n] === undefined));
  if (optionals.length && numFields.length && omitTraces.length && !omitTraces.some((t) => numFields.some((n) => isNum(t.step.body[n]) && Math.abs(t.step.body[n]) >= 1000)))
    gaps.push({ field: "__conditional__", region: "omission-under-extreme", severity: "systemic" });

  return { fields: fieldReport, correlatedPairs, gaps };
}
