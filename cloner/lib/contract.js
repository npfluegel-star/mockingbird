// CONTRACT SNAPSHOT + DIFF — a recovered rules.json is a machine-readable CONTRACT. snapshotContract
// normalizes it to a stable, comparable shape; diffContracts classifies every change between two
// snapshots as BREAKING (a client that worked against `old` could now fail) or SAFE (backward-
// compatible). Powers `snapshot` + `diff` — a contract-drift CI gate, built on the recovery engine.

// the rule attributes that define a field's contract (order-stable; ignores seed/example/runtime noise)
function snapshotField(f) {
  const s = { type: String(f.type || "string") };
  if (f.required) s.required = true;
  if (f.enum) s.enum = [...f.enum].map(String).sort();
  if (f.format) s.format = f.format;
  if (f.pattern) s.pattern = String(f.pattern);
  if (f.minLength != null) s.minLength = f.minLength;
  if (f.maxLength != null) s.maxLength = f.maxLength;
  if (f.min != null) s.min = Number(f.min);
  if (f.max != null) s.max = Number(f.max);
  if (f.foreignKey) s.foreignKey = f.foreignKey.resource;
  if (f.unique) s.unique = true;
  if (f.writeOnly) s.writeOnly = true; // input-only (never returned) — relevant to the write contract
  if (f.server || f.computed || f.aggregate) s.output = true; // server-managed/derived (read contract)
  return s;
}

// rules.json (or an already-snapshotted contract) → { resources: { name: { path, fields: {name: rule} } } }
export function snapshotContract(rules) {
  if (rules && rules.__contract) return rules; // already a snapshot
  const resources = {};
  for (const r of rules.resources || []) {
    const fields = {};
    for (const f of [...(r.fields || [])].sort((a, b) => a.name.localeCompare(b.name))) fields[f.name] = snapshotField(f);
    resources[r.name] = { path: r.path, fields };
  }
  return { __contract: 1, resources };
}

// numeric-tightening helpers
const tighter = (o, n, dir) => o != null && n != null && (dir === "up" ? n > o : n < o);

// compare one field's rules; push classified changes
function diffField(res, name, o, n, out) {
  const at = { resource: res, field: name };
  if (o.type !== n.type) out.push({ ...at, kind: "type-changed", detail: `${o.type} → ${n.type}`, breaking: true });
  if (!o.required && n.required) out.push({ ...at, kind: "now-required", detail: "optional → required", breaking: true });
  if (o.required && !n.required) out.push({ ...at, kind: "now-optional", detail: "required → optional", breaking: false });
  // enum: values removed (narrowed) = breaking; only added (widened) = safe; enum introduced = breaking
  if (o.enum || n.enum) {
    const oe = new Set(o.enum || []), ne = new Set(n.enum || []);
    const removed = [...oe].filter((v) => !ne.has(v)), added = [...ne].filter((v) => !oe.has(v));
    if (!o.enum && n.enum) out.push({ ...at, kind: "enum-added", detail: `now restricted to [${n.enum.join(", ")}]`, breaking: true });
    else if (o.enum && !n.enum) out.push({ ...at, kind: "enum-removed", detail: "no longer restricted", breaking: false });
    else { if (removed.length) out.push({ ...at, kind: "enum-narrowed", detail: `removed ${removed.join(", ")}`, breaking: true }); if (added.length) out.push({ ...at, kind: "enum-widened", detail: `added ${added.join(", ")}`, breaking: false }); }
  }
  // format / pattern: added or changed = breaking (stricter); removed = safe
  for (const key of ["format", "pattern"]) {
    if (o[key] !== n[key]) { if (n[key] && o[key] !== n[key]) out.push({ ...at, kind: `${key}-${o[key] ? "changed" : "added"}`, detail: `${o[key] || "∅"} → ${n[key]}`, breaking: true }); else if (o[key] && !n[key]) out.push({ ...at, kind: `${key}-removed`, detail: `${o[key]} → ∅`, breaking: false }); }
  }
  // length/range: a smaller ceiling or bigger floor rejects previously-valid input = breaking
  if (tighter(o.maxLength, n.maxLength, "down")) out.push({ ...at, kind: "maxLength-lowered", detail: `${o.maxLength} → ${n.maxLength}`, breaking: true });
  if (tighter(o.maxLength, n.maxLength, "up")) out.push({ ...at, kind: "maxLength-raised", detail: `${o.maxLength} → ${n.maxLength}`, breaking: false });
  if (tighter(o.minLength, n.minLength, "up")) out.push({ ...at, kind: "minLength-raised", detail: `${o.minLength} → ${n.minLength}`, breaking: true });
  if (tighter(o.min, n.min, "up")) out.push({ ...at, kind: "min-raised", detail: `${o.min} → ${n.min}`, breaking: true });
  if (tighter(o.max, n.max, "down")) out.push({ ...at, kind: "max-lowered", detail: `${o.max} → ${n.max}`, breaking: true });
  if (!o.unique && n.unique) out.push({ ...at, kind: "now-unique", detail: "added a uniqueness constraint", breaking: true });
}

// two contract snapshots → classified changes
export function diffContracts(oldRules, newRules) {
  const a = snapshotContract(oldRules), b = snapshotContract(newRules);
  const changes = [];
  const aRes = a.resources, bRes = b.resources;
  for (const name of Object.keys(aRes)) if (!bRes[name]) changes.push({ resource: name, kind: "resource-removed", detail: `endpoint ${aRes[name].path} gone`, breaking: true });
  for (const name of Object.keys(bRes)) if (!aRes[name]) changes.push({ resource: name, kind: "resource-added", detail: `new endpoint ${bRes[name].path}`, breaking: false });
  for (const name of Object.keys(aRes)) {
    if (!bRes[name]) continue;
    const of = aRes[name].fields, nf = bRes[name].fields;
    if (aRes[name].path !== bRes[name].path) changes.push({ resource: name, kind: "path-changed", detail: `${aRes[name].path} → ${bRes[name].path}`, breaking: true });
    for (const fn of Object.keys(of)) if (!nf[fn]) changes.push({ resource: name, field: fn, kind: "field-removed", detail: "field gone", breaking: true });
    for (const fn of Object.keys(nf)) if (!of[fn]) changes.push({ resource: name, field: fn, kind: "field-added", detail: nf[fn].required ? "new REQUIRED field" : "new optional field", breaking: !!nf[fn].required });
    for (const fn of Object.keys(of)) if (nf[fn]) diffField(name, fn, of[fn], nf[fn], changes);
  }
  const breaking = changes.filter((c) => c.breaking), safe = changes.filter((c) => !c.breaking);
  return { changes, breaking, safe, summary: { total: changes.length, breaking: breaking.length, safe: safe.length } };
}

// human-readable report
export function formatDiff(diff) {
  const line = (c) => `  ${c.breaking ? "✗" : "•"} ${c.resource}${c.field ? "." + c.field : ""}: ${c.kind} — ${c.detail}`;
  const L = [];
  if (!diff.changes.length) return "✓ no contract changes";
  if (diff.breaking.length) L.push(`BREAKING (${diff.breaking.length}):`, ...diff.breaking.map(line));
  if (diff.safe.length) L.push(`SAFE (${diff.safe.length}):`, ...diff.safe.map(line));
  L.push(`\n${diff.summary.breaking} breaking, ${diff.summary.safe} safe`);
  return L.join("\n");
}
