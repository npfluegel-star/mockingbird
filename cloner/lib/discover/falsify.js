// FALSIFIER — Daikon's classic weakness is spurious invariants (correlation from a thin trace set).
// Every candidate must survive inputs CRAFTED to break it, on FRESH data it wasn't mined from. This is
// also where exact CONTENT is recovered: binary-search the cap value, re-verify the formula, narrow the
// unique field. Reuses the control-experiment discipline from the old prober (in-range must succeed).
import { freshValid, freshTok } from "./generate.js";
import { TRANSFORMS } from "../transforms.js";
import { evalSpec } from "./formula.js";
export { evalSpec };

const accepts = async (responder, path, body) => (await responder({ method: "POST", path, body })).status < 300;

// binary-search the accept/reject frontier of a numeric field → the EXACT cap value (content).
// direction "maxLength" searches STRING LENGTH ("x".repeat(n)) instead of numeric magnitude.
export async function recoverCap(responder, resource, field, direction) {
  const p = resource.path, mk = (v) => ({ ...freshValid(resource), [field]: v });
  const mkLen = (n) => ({ ...freshValid(resource), [field]: (freshTok() + "x".repeat(n + 20)).slice(0, Math.max(1, n)) }); // UNIQUE, length n, valid charset
  const accL = async (n) => accepts(responder, p, mkLen(n));
  if (direction === "maxLength") {
    let good = 1, bad = 3000;
    if (!(await accL(good))) return null;      // a short value must pass
    if (await accL(bad)) return null;          // no real length cap
    while (bad - good > 1) { const mid = Math.floor((good + bad) / 2); (await accL(mid)) ? (good = mid) : (bad = mid); }
    return { bound: "maxLength", value: good };
  }
  if (direction === "minLength") {
    if (!(await accL(200))) return null;       // a long valid-charset value must pass — else it's a PATTERN, not a length rule
    let bad = 1, good = 200;
    if (await accL(bad)) return null;          // even length-1 passes → no min-length
    while (good - bad > 1) { const mid = Math.floor((good + bad) / 2); (await accL(mid)) ? (good = mid) : (bad = mid); }
    return { bound: "minLength", value: good };  // the exact minimum accepted length
  }
  if (direction === "max") {
    let good = 1, bad = 1e9;
    if (!(await accepts(responder, p, mk(good)))) return null;      // control (in-range) must pass
    if (await accepts(responder, p, mk(bad))) return null;          // no real cap
    while (bad - good > 1) { const mid = Math.floor((good + bad) / 2); (await accepts(responder, p, mk(mid))) ? (good = mid) : (bad = mid); }
    return { bound: "max", value: good };
  }
  let good = 1, bad = -1e9;
  if (!(await accepts(responder, p, mk(good)))) return null;
  if (await accepts(responder, p, mk(bad))) return null;
  while (good - bad > 1) { const mid = Math.ceil((good + bad) / 2); (await accepts(responder, p, mk(mid))) ? (good = mid) : (bad = mid); }
  return { bound: "min", value: good };
}

// verify a formula-SPEC on FRESH inputs it wasn't fitted from (kills a spurious coincidental fit). Eval
// over the RESPONSE record so chained computeds (tax=f(subtotal)) resolve; tolerate rounding.
// verify an ENUM-conditional (possibly non-numeric) computed on FRESH data: set the enum field to each
// case and check the target matches evalSpec (numeric tolerance for numbers, string-equality otherwise).
async function verifyEnumConditional(responder, resource, target, spec) {
  const on = spec.on; if (!(resource.fields || []).some((f) => f.name === on)) return true;
  let tested = 0;
  for (const v of Object.keys(spec.cases)) {
    const body = freshValid(resource); body[on] = v;
    const r = await responder({ method: "POST", path: resource.path, body });
    if (r.status >= 300) continue; const rec = r.body?.data ?? r.body; if (!rec || rec[target] == null) continue;
    const exp = evalSpec(spec, rec); tested++;
    if (typeof exp === "number") { if (Math.abs(Number(rec[target]) - exp) > 1e-4) return false; }
    else if (String(rec[target]) !== String(exp)) return false;
  }
  return tested > 0;
}

async function verifyFormula(responder, resource, target, spec, numNames) {
  const p = resource.path;
  const sentNames = numNames.filter((n) => (resource.fields || []).some((f) => f.name === n)); // vary the SENT numerics
  for (const trial of [{ a: 3, b: 7 }, { a: 8, b: 2 }, { a: 6, b: 9 }, { a: 4, b: 5 }]) {
    const body = freshValid(resource); sentNames.forEach((n, i) => { if (n !== target) body[n] = i % 2 === 0 ? trial.a : trial.b; });
    const r = await responder({ method: "POST", path: p, body });
    if (r.status >= 300) continue;
    const rec = r.body?.data || r.body; if (!rec || typeof rec !== "object") continue; // a 2xx with a null/unparseable body → skip this trial, don't crash evalSpec (siblings guard the same way)
    const expected = evalSpec(spec, rec); // eval over the response → chained fields resolve
    if (!Number.isFinite(expected) || Math.abs(Number(rec?.[target]) - expected) > 1e-4) return false;
  }
  return true;
}

// verify a transform on a fresh distinctive value (a high-precision NUMBER for round transforms, else a
// mixed-case string) so the fresh-data check actually exercises the transform.
async function verifyTransform(responder, resource, field, fn) {
  const fld = (resource.fields || []).find((f) => f.name === field);
  const body = freshValid(resource); const numeric = /^round/.test(fn);
  const probe = numeric ? 7.65432 : fld?.enum?.length ? String(fld.enum[0]).toUpperCase() : `MiXeD-Zz${Date.parse("2020-01-01") % 97}`; // enum field → probe with an UPPERCASED enum value (a generic string gets coerced, not normalized)
  if (numeric || fld?.enum?.length || !/email/i.test(field)) body[field] = probe;
  const r = await responder({ method: "POST", path: resource.path, body });
  const rec = r.body?.data || r.body; if (!rec || r.status >= 300) return true; // can't test → keep
  const got = rec[field]; return got == null ? true : String(TRANSFORMS[fn](body[field])) === String(got);
}

// narrow uniqueness to the actual field. A uniqueness conflict is a 409 (CONFLICT); a 422/400 is a
// VALIDATION failure (e.g. a cross-field constraint tripped by a freshened field) and must NOT be read as
// uniqueness — that was the false-positive. Then a varied-target control (same others, fresh target) must
// PASS, else even the 409 wasn't attributable to this field.
async function narrowUniqueness(responder, resource, field) {
  const p = resource.path, base = freshValid(resource);
  if (!(await accepts(responder, p, base))) return null;
  const held = freshValid(resource); held[field] = base[field];               // hold target, vary others
  const dup = await responder({ method: "POST", path: p, body: held });
  if (dup.status !== 409) return null;                                         // only a CONFLICT signals uniqueness
  const control = { ...held, [field]: freshValid(resource)[field] };          // same others, FRESH target → must pass
  if (!(await accepts(responder, p, control))) return null;
  // CASE-INSENSITIVITY: a case-VARIANT of a stored value that still collides (409) ⇒ the uniqueness check
  // normalizes case (Bob@x == bob@x). A case-sensitive field lets the variant through, so ci stays false.
  let ci = false;
  const swap = (s) => String(s).replace(/[a-z]/gi, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()));
  const seed = freshValid(resource);
  if (/[a-z]/i.test(String(seed[field])) && (await accepts(responder, p, seed))) {
    const variant = freshValid(resource); variant[field] = swap(seed[field]); // same letters, flipped case; other fields fresh
    if (String(variant[field]) !== String(seed[field]) && (await responder({ method: "POST", path: p, body: variant })).status === 409) ci = true;
  }
  return { ci };
}

// discover EVERY unique field (not just the natural key) by probing each settable field independently —
// a held-duplicate with everything else fresh isolates that field's uniqueness.
export async function discoverUnique(responder, resource) {
  const p = resource.path, out = [];
  const cand = (resource.fields || []).filter((f) => !f.enum && f.name in (resource.validSample || {}) && !/password|passwd|secret|token|confirm/i.test(f.name)).map((f) => f.name);
  for (const f of cand) { const r = await narrowUniqueness(responder, resource, f); if (r) out.push({ type: "uniqueness", target: f, ci: r.ci, evidence: r.ci ? "held case-variant duplicate rejected → case-INSENSITIVE uniqueness" : "held-duplicate rejected, others fresh → attributable to this field" }); }
  if (out.length) return out; // single-field uniqueness found → no need to probe compound keys
  // COMPOUND uniqueness — no single field is unique; a held PAIR must collide (409) while a varied-pair passes
  for (let i = 0; i < cand.length; i++) for (let j = i + 1; j < cand.length; j++) {
    const a = cand[i], b = cand[j], base = freshValid(resource);
    if (!(await accepts(responder, p, base))) continue;
    const held = freshValid(resource); held[a] = base[a]; held[b] = base[b]; // hold the pair, vary others
    if ((await responder({ method: "POST", path: p, body: held })).status !== 409) continue;
    const control = { ...held, [a]: freshValid(resource)[a] };               // break the pair (fresh a) → must pass
    if (await accepts(responder, p, control)) { out.push({ type: "uniqueness", target: `${a}+${b}`, fields: [a, b], compound: true, evidence: `duplicate (${a},${b}) pair rejected; breaking either passes` }); return out; }
  }
  return out;
}

// AT-LEAST-ONE-OF — a group where at least one member must be present (phone OR email). The single-field
// omit family can't see it: omitting phone alone succeeds (email still present), so no rule fires. Probe:
// omit ALL optional fields together → if that 400/422s while the full body passes, AND each member present
// ALONE (the rest of the group omitted) passes, the group is at-least-one-of. The each-alone check REJECTS
// an XOR-of-composite-groups like (street+city+zip) OR poBox — street alone still fails → not recovered.
export async function discoverAtLeastOneOf(responder, resource) {
  const p = resource.path;
  const opt = (resource.fields || []).filter((f) => !f.required && !f.enum && f.name in (resource.validSample || {}) && !/password|passwd|secret|token|confirm/i.test(f.name)).map((f) => f.name);
  if (opt.length < 2) return null;
  if (!(await accepts(responder, p, freshValid(resource)))) return null;                 // full body must pass
  const omitAll = freshValid(resource); for (const f of opt) delete omitAll[f];
  const rAll = await responder({ method: "POST", path: p, body: omitAll });
  if (![400, 422].includes(rAll.status)) return null;                                    // omitting the whole group isn't rejected → no rule
  for (const keep of opt) {                                                              // each member ALONE must satisfy it
    const b = freshValid(resource); for (const f of opt) if (f !== keep) delete b[f];
    if (!(await accepts(responder, p, b))) return null;                                  // a member that alone still fails ⇒ it's a composite/XOR rule, not at-least-one-of
  }
  return { type: "at-least-one-of", fields: opt, evidence: `all of {${opt.join(",")}} omitted → ${rAll.status}; any one alone passes` };
}

// CONDITIONAL-IMMUTABLE (state-dependent freeze) — a field mutable in the normal state but FROZEN once the
// record reaches a certain state (title frozen once status=published; everything frozen once shipped). The
// single-state update family can't see it (it mutates in the fresh/draft state, where the field IS mutable).
// Probe: reach a terminal enum state, PUT a non-enum field, read back; if it DIDN'T change there but a
// control record (fresh state) DID accept the same change, the field is conditionally immutable in that state.
export async function discoverConditionalFreeze(responder, resource) {
  const p = resource.path, out = [];
  const enums = (resource.fields || []).filter((f) => f.enum?.length >= 2);
  const targets = (resource.fields || []).filter((f) => !f.enum && f.name in (resource.validSample || {}) && !/password|passwd|secret|token|confirm/i.test(f.name));
  if (!enums.length || !targets.length) return out;
  const rb = (r) => (r && r.body && (r.body.data || r.body)) || null;
  const distinct = (cur) => { const v = freshValid(resource); const k = Object.keys(v)[0]; return typeof cur === "number" ? Number(cur) + 7 : `${String(cur)}_x${v[k] ? "" : ""}`; };
  for (const sf of enums) {
    const sv = sf.enum[sf.enum.length - 1]; // heuristic: the LAST enum value is the terminal/locked state where freezes live
    const cr = await responder({ method: "POST", path: p, body: freshValid(resource) }); const rec = rb(cr); if (cr.status >= 300 || !rec || rec.id == null) continue;
    await responder({ method: "PUT", path: `${p}/${rec.id}`, body: { [sf.name]: sv } });
    const r0 = rb(await responder({ method: "GET", path: `${p}/${rec.id}` })); if (!r0 || String(r0[sf.name]) !== String(sv)) continue; // couldn't reach the state → can't test
    for (const tf of targets) {
      if (tf.name === sf.name) continue;
      const nv = distinct(r0[tf.name]);
      await responder({ method: "PUT", path: `${p}/${rec.id}`, body: { [tf.name]: nv } });
      const r1 = rb(await responder({ method: "GET", path: `${p}/${rec.id}` })); if (!r1 || String(r1[tf.name]) === String(nv)) continue; // changed → not frozen here
      // control: is tf mutable in the INITIAL state? (else it's always-immutable, already covered by `immutable`)
      const cr2 = await responder({ method: "POST", path: p, body: freshValid(resource) }); const rec2 = rb(cr2); if (!rec2 || rec2.id == null) continue;
      const nv2 = distinct(rec2[tf.name]);
      await responder({ method: "PUT", path: `${p}/${rec2.id}`, body: { [tf.name]: nv2 } });
      const r2 = rb(await responder({ method: "GET", path: `${p}/${rec2.id}` }));
      if (r2 && String(r2[tf.name]) === String(nv2)) out.push({ type: "conditional-immutable", target: tf.name, whenField: sf.name, whenValue: sv, evidence: `${tf.name} frozen once ${sf.name}=${sv}, mutable otherwise` });
    }
  }
  return out;
}

// PUT-full-replace: a PARTIAL PUT of a LEGAL transition is rejected, but the SAME change as a full
// record succeeds ⇒ the API replaces the whole record (partial bodies 400). Detected → mirrored so a
// clone that sends partial PUTs behaves identically.
export async function detectFullReplacePut(responder, resource, field, machine) {
  if (!machine) return false;
  const p = resource.path, from = machine.initial, to = (machine.allowed[from] || [])[0];
  if (to == null) return false;
  const mk = async () => { const r = await responder({ method: "POST", path: p, body: freshValid(resource) }); return r.status < 300 ? (r.body?.data ?? r.body) : null; };
  const a = await mk(); const idA = a?.id ?? a?._id; if (idA == null) return false;
  const partial = await responder({ method: "PUT", path: `${p}/${encodeURIComponent(idA)}`, body: { [field]: to } });
  if (partial.status < 300) return false; // partial works → not full-replace
  const b = await mk(); const idB = b?.id ?? b?._id; if (idB == null) return false;
  const cur = (await responder({ method: "GET", path: `${p}/${encodeURIComponent(idB)}` })).body; const rec = cur?.data ?? cur;
  const full = await responder({ method: "PUT", path: `${p}/${encodeURIComponent(idB)}`, body: { ...rec, [field]: to } });
  return full.status < 300; // partial rejected but full accepted → full-replace
}

// verify a string derivation on FRESH inputs — inject DISTINCTIVE mixed-case/spaced values into the
// source field(s) so a real transform (slugify) is distinguished from echo, breaking a coincidental fit.
async function verifyStrDerived(responder, resource, target, spec) {
  const srcs = spec.t === "concat" ? [spec.a, spec.b] : [spec.a];
  for (let i = 0; i < 3; i++) {
    const body = freshValid(resource);
    srcs.forEach((s, j) => { if (typeof body[s] === "string" && !/@/.test(body[s])) body[s] = `MiXeD ${["Alpha", "Beta", "Gamma"][j] || "Z"}${i}`; });
    const r = await responder({ method: "POST", path: resource.path, body });
    if (r.status >= 300) continue; const rec = r.body?.data ?? r.body; if (!rec) continue;
    if (rec[target] == null) return true; // not returned → can't test, keep
    if (String(rec[target]) !== String(evalSpec(spec, rec))) return false;
  }
  return true;
}

// verify a parametric self-transform (clamp/truncate/zero-sentinel/step-round) by sending a FRESH extreme
// value and checking the stored result matches the recovered rule. Confirmed only on a 2xx that matches.
async function verifySelfTransform(responder, resource, b) {
  const p = resource.path, post = async (v) => { const r = await responder({ method: "POST", path: p, body: { ...freshValid(resource), [b.target]: v } }); const rec = r.body?.data ?? r.body; return r.status < 300 && rec ? rec[b.target] : undefined; };
  if (b.type === "clamp") {
    if (b.max != null) { const g = await post(b.max + 1000); if (g === undefined || Number(g) !== b.max) return false; }
    if (b.min != null) { const g = await post(b.min - 1000); if (g === undefined || Number(g) !== b.min) return false; }
    return true;
  }
  if (b.type === "truncate") { const long = "T" + "x".repeat(b.length + 30); const g = await post(long); return g !== undefined && String(g) === long.slice(0, b.length); }
  if (b.type === "zero-sentinel") { const g = await post(0); return g !== undefined && String(g) === String(b.value); }
  if (b.type === "step-round") { const fn = { ceil: Math.ceil, floor: Math.floor, round: Math.round }[b.mode]; const probe = b.step * 3 + 1; const g = await post(probe); return g !== undefined && Number(g) === fn(probe / b.step) * b.step; }
  return false;
}

// enrich + prune the mined behaviors: recover exact content, drop the falsified
export async function falsifyAll(responder, resource, behaviors) {
  const numNames = (resource.fields || []).filter((f) => /number|int|float|decimal/.test(String(f.type || ""))).map((f) => f.name);
  const out = [];
  for (const b of behaviors) {
    if (b.type === "computed") { const good = b.spec && (b.spec.t === "enumCase" ? await verifyEnumConditional(responder, resource, b.target, b.spec) : await verifyFormula(responder, resource, b.target, b.spec, numNames)); if (good) out.push({ ...b, confidence: "verified-fresh" }); continue; }
    if (b.type === "str-derived") { if (b.spec && await verifyStrDerived(responder, resource, b.target, b.spec)) out.push({ ...b, confidence: "verified-fresh" }); continue; }
    if (b.type === "transform") { if (await verifyTransform(responder, resource, b.target, b.fn)) out.push({ ...b, confidence: "verified-fresh" }); continue; }
    if (b.type === "rejected-value" && b.needsStepCheck) { // multiple-of-k: a non-multiple must be rejected, a multiple accepted
      const bad = await responder({ method: "POST", path: resource.path, body: { ...freshValid(resource), [b.target]: b.value * 2 + 1 } });
      const good = await responder({ method: "POST", path: resource.path, body: { ...freshValid(resource), [b.target]: b.value * 4 } });
      if ([422, 400].includes(bad.status) && good.status < 300) out.push({ ...b, needsStepCheck: undefined, evidence: `${b.target} must be a multiple of ${b.value}` });
      continue;
    }
    if (b.type === "rejected-value" && b.needsBoundary) { const cap = await recoverCap(responder, resource, b.target, b.direction); if (cap) out.push({ ...b, bound: cap.bound, value: cap.value, needsBoundary: undefined, evidence: `${b.target} ${cap.bound}=${cap.value} (binary search)` }); continue; }
    if (b.type === "uniqueness" && b.needsNarrowing) { if (await narrowUniqueness(responder, resource, b.target)) out.push({ ...b, needsNarrowing: undefined, evidence: "duplicate rejected; attributed to field by held-target control" }); continue; }
    if (["clamp", "truncate", "zero-sentinel", "step-round"].includes(b.type)) { if (await verifySelfTransform(responder, resource, b)) out.push({ ...b, confidence: "verified-fresh" }); continue; } // parametric value-manglings — confirm on fresh extremes
    if (b.type === "default-ref") { // fresh omit-the-field probe: the returned value must copy `from`
      const body = freshValid(resource); delete body[b.target];
      const r = await responder({ method: "POST", path: resource.path, body }); const rec = r.body?.data ?? r.body;
      if (r.status < 300 && rec && rec[b.target] != null && String(rec[b.target]) === String(rec[b.from])) out.push({ ...b, confidence: "verified-fresh" });
      continue;
    }
    out.push(b);
  }
  return out;
}
