// VERIFY — the predict→probe→VERIFY step. Given candidate hidden behaviors (heuristic ∪ LLM) and a
// LIVE instance you can probe (an owned/sandbox system), it confirms or refutes each candidate against
// that server, so the emitted scaffold enforces only VERIFIED-true logic and flags the rest honestly.
// Generalizes the oracle prober to any recovered spec by synthesizing a valid sample from its fields.
import { runProbe, matchesOracleBehavior } from "./prober.js";

const accepted = (f) => !f.server && !f.computed && !f.aggregate;

// a minimal VALID create body for a resource, from its recovered fields — so the prober can make records
export function synthValidSample(resource) {
  const s = {};
  for (const f of resource.fields || []) {
    if (!accepted(f)) continue;
    if (!f.required && !/email/i.test(f.name) && f.name !== "email") continue; // include required + email (the usual natural key)
    s[f.name] = sampleValue(f);
  }
  // always give a valid email if the resource has one (probes vary it)
  const emailF = (resource.fields || []).find((f) => f.type === "email" || /email/i.test(f.name));
  if (emailF && s[emailF.name] == null) s[emailF.name] = "valid@example.com";
  return s;
}
// type-aware valid value (C5): cover url/date/uuid/phone so format-constrained required fields don't
// silently 422 the create. A genuinely underivable field (foreign-key ref) still falls through to a
// placeholder that the server will likely reject → the probe is honestly inconclusive, not a guess.
function sampleValue(f) {
  const name = f.name || "", type = String(f.type || "");
  if (f.enum && f.enum.length) return f.enum[0];
  if (type === "email" || /email/i.test(name)) return "valid@example.com";
  if (/password|passwd|secret/i.test(name)) return "s3cretpw";
  if (type === "url" || type === "uri" || /url|uri|link|website|avatar|image|photo/i.test(name)) return "https://example.com/x";
  if (type === "uuid" || type === "guid" || /uuid|guid/i.test(name)) return "00000000-0000-4000-8000-000000000000";
  if (type === "date" || type === "datetime" || /(^|_)(date|time)($|_)|_at$/i.test(name)) return "2024-01-01T00:00:00Z";
  if (/phone|tel|mobile/i.test(name)) return "+15555550123";
  if (type.startsWith("number") || type === "integer" || type === "int" || type === "float" || type === "decimal") return 1;
  if (type === "boolean" || type === "bool") return true;
  return "sample";
}

// a resource shape the prober understands: { path, contract:{fields}, validSample }.
// An explicit res.validSample wins (real targets need real bodies — FK ids, url arrays — synth can't guess).
export function proberResource(res) {
  return { path: res.path, contract: { name: res.name, fields: res.fields || [] }, validSample: res.validSample || synthValidSample(res) };
}

// probe every candidate against the live instance; return each tagged with verdict + evidence.
// `throttleMs` spaces out probes so a burst-rate-limited target (e.g. PocketBase auth) isn't tripped.
export async function verifyCandidates(candidates, res, liveBase, { throttleMs = 0 } = {}) {
  const pr = proberResource(res);
  const out = [];
  for (const c of candidates) { out.push({ ...c, ...(await runProbe(c, liveBase, pr)) }); if (throttleMs) await new Promise((r) => setTimeout(r, throttleMs)); }
  return out;
}

// dedupe a candidate list (heuristic ∪ LLM) by type+target+params
export function dedupeCandidates(list) {
  const seen = new Set();
  // key includes from/to/value so distinct variants (min vs max cap, different transition edges) survive (C6)
  return list.filter((p) => { const k = `${p.type}/${p.target || p.whenField}/${p.from ?? ""}/${p.to ?? p.whenValue ?? ""}/${p.value ?? ""}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

export { matchesOracleBehavior };
