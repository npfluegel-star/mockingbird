// INVARIANT MINER (Daikon-style). Turns the differential harness's divergences + traces into TYPED
// behaviors WITH CONTENT — not just "a cap exists" but the formula / the transform fn / the exact
// value. A candidate is a hypothesis; the falsifier (falsify.js) and boundary search recover exact
// values before anything is reported as confirmed.
import { TRANSFORMS } from "../transforms.js";
import { fitFormula, formulaStr, fitStringDerivation, fitStringMetric, fitEnumConditional, fitArrayComputed, specDeps } from "./formula.js"; // extended fitter (rate/round/piecewise/chained/string/metric/enum/array)
export { fitFormula, formulaStr };

const isNum = (f) => /number|int|float|decimal/.test(String(f.type || ""));

export function mineBehaviors({ divergences, traces }, resource) {
  const fields = resource.fields || [];
  const numNames = fields.filter(isNum).map((f) => f.name);
  const strNames0 = fields.filter((f) => !isNum(f) && !f.enum && f.type !== "email" && !/email/i.test(f.name)).map((f) => f.name); // string source fields (for wordcount/length)
  const enumNames0 = fields.filter((f) => f.enum?.length).map((f) => f.name); // enum fields (for enum-conditional computeds)
  const arrNames = fields.filter((f) => /array/.test(String(f.type || ""))).map((f) => f.name); // array fields (for sum/count computeds)
  const behaviors = [], claimed = new Set();
  const push = (b) => { behaviors.push(b); claimed.add(b.target); };
  const ok = traces.filter((t) => t.step.method === "POST" && t.family !== "enum-input" && t.family !== "normalize" && t.targetStatus < 300 && t.targetRecord && typeof t.targetRecord === "object" && !Array.isArray(t.targetRecord)); // enum-input + normalize probes are QUARANTINED from general per-field classification (out-of-enum / empty-"" values corrupt the enum/honored-input checks) — each has its own dedicated mining below

  // per-field (sent, got) observations over successful creates
  const perField = {};
  for (const t of ok) for (const f of Object.keys(t.targetRecord)) (perField[f] ||= []).push({ sent: t.sent?.[f], got: t.targetRecord[f] });

  // 1. COMPUTED — GREEDY dependency-ordered fit. A field is fit using only ALREADY-RESOLVED fields
  // (honored inputs first, then resolved computeds), which guarantees an ACYCLIC chain — so tax fits off
  // subtotal/inputs, never off `total` (which would be circular). Carries a structured spec.
  const kept = (n) => ok.every((t) => t.sent?.[n] === undefined || Number(t.sent[n]) === 0 || String(t.targetRecord[n]) === String(t.sent[n])); // tolerate a 0-coercion (x||default) — it's a sentinel behavior (surfaces as a gap), not proof the field isn't an honored input
  const inputNums = numNames.filter((n) => ok.some((t) => t.sent?.[n] !== undefined) && kept(n)); // honored numeric inputs
  const computedCands = numNames.filter((n) => !inputNums.includes(n) && (ok.some((t) => t.sent?.[n] !== undefined && Number(t.targetRecord[n]) !== Number(t.sent[n])) || ok.every((t) => t.sent?.[n] === undefined)));
  const resolved = new Set(inputNums), unresolved = new Set(computedCands);
  let progress = true;
  while (progress && unresolved.size) {
    progress = false;
    for (const target of [...unresolved]) {
      const inputs = [...resolved];
      const rows = ok.map((t) => ({ y: Number(t.targetRecord[target]), x: Object.fromEntries(inputs.map((n) => [n, Number(t.targetRecord[n])])) })).filter((r) => Number.isFinite(r.y) && Object.values(r.x).every(Number.isFinite));
      if (rows.length < 3) continue;
      let spec = fitFormula(rows);
      if (!spec) { const srows = ok.filter((t) => Number.isFinite(Number(t.targetRecord[target]))).map((t) => ({ y: Number(t.targetRecord[target]), rec: t.targetRecord })); spec = fitStringMetric(srows, strNames0); } // numeric derived from a STRING (wordcount/length)
      if (!spec) spec = fitEnumConditional(ok, target, enumNames0, numNames); // value conditional on an ENUM (fee=method?15:5)
      if (!spec) spec = fitArrayComputed(ok.filter((t) => Number.isFinite(Number(t.targetRecord[target]))).map((t) => ({ y: Number(t.targetRecord[target]), rec: t.targetRecord })), arrNames); // sum/count of an array field
      if (spec) { push({ type: "computed", target, spec, formula: formulaStr(spec), evidence: `${target} == ${formulaStr(spec)} across ${rows.length} traces` }); resolved.add(target); unresolved.delete(target); progress = true; }
    }
  }

  // 1b. STRING derivations — a server-derived string field == T(otherField) (slug=slugify/reverse(name))
  // or concat (fullName=first+" "+last). Fit over source string fields before it falls to server-set.
  const strNames = strNames0;
  for (const target of strNames) {
    if (claimed.has(target)) continue;
    const derived = ok.some((t) => t.sent?.[target] !== undefined && String(t.targetRecord[target]) !== String(t.sent[target])) || ok.every((t) => t.sent?.[target] === undefined);
    if (!derived) continue;
    const rows = ok.filter((t) => t.targetRecord[target] != null).map((t) => ({ y: String(t.targetRecord[target]), rec: t.targetRecord }));
    if (rows.length < 3) continue;
    const spec = fitStringDerivation(rows, strNames.filter((n) => n !== target));
    if (spec) push({ type: "str-derived", target, spec, formula: formulaStr(spec), evidence: `${target} == ${formulaStr(spec)} across ${rows.length} traces` });
  }

  // 1b-2. ENUM-CONDITIONAL (non-numeric) — a boolean/string field whose value is decided by an enum
  // (published = status==live). The numeric computed loop only fits numeric targets; this catches the
  // any-type case. Runs before §2 so the field isn't mis-labeled server-set/ignored-input.
  for (const target of strNames0) {
    if (claimed.has(target)) continue;
    const derived = ok.some((t) => t.sent?.[target] !== undefined && String(t.targetRecord[target]) !== String(t.sent[target])) || ok.every((t) => t.sent?.[target] === undefined);
    if (!derived) continue;
    const spec = fitEnumConditional(ok, target, enumNames0, numNames);
    if (spec) push({ type: "computed", target, spec, formula: formulaStr(spec), evidence: `${target} == ${formulaStr(spec)} (enum-conditional)` });
  }

  // 1c. DEFAULT-REF — a field that, WHEN OMITTED, is filled with ANOTHER field's value (displayName ←
  // username). Distinct from a constant default (§2) and from str-derived (which fits ALWAYS-derived
  // fields). Needs: omitted in ≥2 creates, each time == some other field's value, and that source VARIES
  // (else it's a plain constant default). Runs before §2 so the field isn't mis-claimed as server-set.
  for (const target of [...strNames0, ...numNames]) {
    if (claimed.has(target)) continue;
    const omitted = ok.filter((t) => t.sent?.[target] === undefined && t.targetRecord[target] != null);
    if (omitted.length < 2) continue;
    const from = [...strNames0, ...numNames].find((n) => n !== target && omitted.every((t) => t.targetRecord[n] != null && String(t.targetRecord[target]) === String(t.targetRecord[n])));
    if (from && new Set(omitted.map((t) => String(t.targetRecord[from]))).size > 1) push({ type: "default-ref", target, from, evidence: `${target} defaults to ${from} when absent (${omitted.length} omissions)` });
  }

  // 2. per-field classification: forced-default → transform → ignored-input → server-set
  for (const [f, obs] of Object.entries(perField)) {
    if (claimed.has(f)) continue;
    const sentObs = obs.filter((o) => o.sent !== undefined);
    const everOverridden = sentObs.some((o) => String(o.got) !== String(o.sent)); // a client value was NOT honored
    const gots = [...new Set(obs.map((o) => String(o.got)))];
    // FORCED-DEFAULT — always one value AND either a sent value was overridden OR it was never sent (a
    // server CONSTANT, e.g. a fixed timestamp/default). A coincidental match on a honored field can't fool
    // it because that field would show >1 value once inputs vary.
    if (gots.length === 1 && (everOverridden || sentObs.length === 0) && obs.length >= 2) { push({ type: "forced-default", target: f, value: obs[0].got, evidence: `always ${JSON.stringify(obs[0].got)}${sentObs.length ? " regardless of input" : " (server constant, never sent)"} (${obs.length})` }); continue; }
    // DEFAULT — filled when ABSENT, honored when present (needs real evidence of both, and no override)
    const notSent = obs.filter((o) => o.sent === undefined), notSentVals = [...new Set(notSent.map((o) => String(o.got)))];
    if (notSent.length >= 2 && notSentVals.length === 1 && sentObs.length >= 1 && !everOverridden) { push({ type: "default", target: f, value: notSent[0].got, evidence: `defaults to ${JSON.stringify(notSent[0].got)} when absent, honored when present` }); continue; }
    let T = null;
    for (const [name, fn] of Object.entries(TRANSFORMS)) if (sentObs.length && sentObs.every((o) => o.sent != null && String(fn(o.sent)) === String(o.got)) && sentObs.some((o) => String(o.sent) !== String(o.got))) { T = name; break; }
    if (T) { push({ type: "transform", target: f, fn: T, evidence: `stored == ${T}(input) across ${sentObs.length} traces` }); continue; }
    if (sentObs.length >= 1 && sentObs.every((o) => String(o.got) !== String(o.sent))) { push({ type: "ignored-input", target: f, evidence: `sent value never stored (${sentObs.length})` }); continue; }
    if (obs.every((o) => o.sent === undefined) && obs.length >= 1) { push({ type: "server-set", target: f, evidence: `present in every response, never client-sent (${obs.length})` }); continue; }
  }

  // 2b. PARAMETRIC SELF-TRANSFORMS — stored == f(the SAME field's input) with a recovered PARAM: clamp[min,max]
  // (value pinned at a bound), truncate[len], zero-sentinel[value] (0→special), step-round[step,mode]. These
  // look honored on normal values but diverge on extremes/sentinels; recover so a clone reproduces (not a gap).
  const gcd2 = (a, b) => (b ? gcd2(b, a % b) : Math.abs(a));
  for (const [f, obs] of Object.entries(perField)) {
    if (claimed.has(f)) continue;
    const sent = obs.filter((o) => o.sent !== undefined && o.sent !== null && o.got != null);
    const diff = sent.filter((o) => String(o.got) !== String(o.sent));
    if (sent.length < 3 || !diff.length) continue; // fully honored or no data → not a self-transform
    const numeric = sent.every((o) => Number.isFinite(Number(o.sent)) && Number.isFinite(Number(o.got)));
    if (numeric) {
      const zero = sent.filter((o) => Number(o.sent) === 0), nz = sent.filter((o) => Number(o.sent) !== 0);
      if (zero.length && Number(zero[0].got) !== 0 && new Set(zero.map((o) => String(o.got))).size === 1 && nz.every((o) => Number(o.got) === Number(o.sent))) { push({ type: "zero-sentinel", target: f, value: zero[0].got, evidence: `${f}: 0 → ${JSON.stringify(zero[0].got)}, else honored` }); continue; }
      const overs = diff.filter((o) => Number(o.got) < Number(o.sent)), unders = diff.filter((o) => Number(o.got) > Number(o.sent));
      const hi = overs.length && new Set(overs.map((o) => String(o.got))).size === 1 ? Number(overs[0].got) : null;
      const lo = unders.length && new Set(unders.map((o) => String(o.got))).size === 1 ? Number(unders[0].got) : null;
      const gotVaries = new Set(sent.map((o) => String(o.got))).size >= 2; // a clamp HONORS a range of in-bound values; a constant-output field (server-set/ignored) is NOT a clamp (guards against a degenerate clamp[c,c])
      if (gotVaries && (hi != null || lo != null) && (hi == null || lo == null || hi > lo) && sent.every((o) => { let v = Number(o.sent); if (hi != null) v = Math.min(v, hi); if (lo != null) v = Math.max(v, lo); return Number(o.got) === v; })) { push({ type: "clamp", target: f, min: lo, max: hi, evidence: `${f} clamped to [${lo}, ${hi}]` }); continue; }
      const step = sent.map((o) => Number(o.got)).filter((v) => Number.isInteger(v) && v !== 0).reduce((a, b) => gcd2(a, b), 0);
      if (step > 1) { const m = [["ceil", Math.ceil], ["floor", Math.floor], ["round", Math.round]].find(([, fn]) => sent.every((o) => fn(Number(o.sent) / step) * step === Number(o.got))); if (m) { push({ type: "step-round", target: f, step, mode: m[0], evidence: `${f} = ${m[0]}(input/${step})*${step}` }); continue; } }
    } else {
      const N = diff[0] != null ? String(diff[0].got).length : null;
      if (N != null && N >= 1 && sent.every((o) => String(o.got) === String(o.sent).slice(0, N))) push({ type: "truncate", target: f, length: N, evidence: `${f} truncated to ${N} chars` });
    }
  }

  // 2c. DEFAULT-WHEN-ABSENT for MANGLED fields — a field that transforms/clamps/truncates its input can ALSO
  // default when omitted; §2's default requires !everOverridden so it misses these (the field IS overridden
  // by the mangle). If such a field is omitted in ≥2 creates with a single constant value, emit a default too.
  const mangleTypes = new Set(["transform", "clamp", "truncate", "zero-sentinel", "step-round", "str-derived"]);
  for (const target of [...new Set(behaviors.filter((b) => mangleTypes.has(b.type)).map((b) => b.target))]) {
    if (behaviors.some((b) => b.type === "default" && b.target === target)) continue;
    const notSent = (perField[target] || []).filter((o) => o.sent === undefined);
    if (notSent.length >= 2 && new Set(notSent.map((o) => String(o.got))).size === 1) behaviors.push({ type: "default", target, value: notSent[0].got, mangled: true, evidence: `defaults to ${JSON.stringify(notSent[0].got)} when absent (mangled when present)` });
  }

  // 2d. ENUM-INPUT handling — from the quarantined out-of-enum probes: the server REJECTS (422 → enum cap),
  // COERCES to a default (invalid → default), or CASE-NORMALIZES (lower). Recovering all three lets a clone
  // reproduce enum input handling instead of echoing an invalid value.
  for (const ef of fields.filter((f) => f.enum?.length)) {
    const et = traces.filter((t) => t.family === "enum-input" && t.step.body && ef.name in t.step.body);
    if (!et.length) continue;
    if (et.every((t) => [400, 422].includes(t.targetStatus))) { if (!behaviors.some((b) => b.type === "rejected-value" && b.target === ef.name)) behaviors.push({ type: "rejected-value", target: ef.name, kind: "enum", direction: "enum", evidence: `out-of-enum ${ef.name} rejected` }); continue; }
    const succ = et.filter((t) => t.targetStatus < 300 && t.targetRecord && ef.name in t.targetRecord); if (!succ.length) continue;
    const sent = String(succ[0].step.body[ef.name]), got = String(succ[0].targetRecord[ef.name]);
    if (got === sent.toLowerCase() && got !== sent && !behaviors.some((b) => b.type === "transform" && b.target === ef.name)) behaviors.push({ type: "transform", target: ef.name, fn: "lower", evidence: `enum ${ef.name} case-normalized (lower)` }); // orthogonal to a default → don't gate on claimed
    else if (ef.enum.map(String).includes(got) && got !== sent && !behaviors.some((b) => b.type === "enum-coerce" && b.target === ef.name)) behaviors.push({ type: "enum-coerce", target: ef.name, default: succ[0].targetRecord[ef.name], evidence: `out-of-enum ${ef.name} → ${JSON.stringify(got)}` });
  }

  // 2e. ARRAY-DEDUP — from the quarantined normalize dup-array probe: a stored array that drops duplicate
  // items (got == unique(sent)) ⇒ the server dedups on write. Recover so a clone reproduces it (else the
  // model echoes the duplicate → a gap). Guarded: the sent array must ACTUALLY have had a duplicate.
  const uniq = (a) => { const seen = new Set(), out = []; for (const x of a) { const k = JSON.stringify(x); if (!seen.has(k)) { seen.add(k); out.push(x); } } return out; };
  for (const f of fields.filter((x) => /array/.test(String(x.type || "")))) {
    if (behaviors.some((b) => b.target === f.name && b.type !== "default")) continue; // a fill-when-absent default is orthogonal to dedup-on-present; a computed/transform/ignored on the array is not
    const dt = traces.filter((t) => t.family === "normalize" && t.step.body && Array.isArray(t.step.body[f.name]) && t.targetStatus < 300 && Array.isArray(t.targetRecord?.[f.name]));
    if (!dt.length) continue;
    if (dt.every((t) => { const sent = t.step.body[f.name], u = uniq(sent); return u.length < sent.length && JSON.stringify(t.targetRecord[f.name]) === JSON.stringify(u); })) behaviors.push({ type: "array-dedup", target: f.name, evidence: `${f.name} deduplicated on write (got == unique(sent))` });
  }

  // 3. not-returned vs create-projection — a field sent but absent from every CREATE response. If it's
  // present on the DETAIL GET, the CREATE response merely projects a subset (keep+return-on-detail, omit on
  // create); if it's absent everywhere, it's genuinely not-returned (write-only).
  const sentFields = new Set(ok.flatMap((t) => Object.keys(t.sent || {})));
  const returned = new Set(ok.flatMap((t) => Object.keys(t.targetRecord)));
  const detailReturned = new Set(traces.filter((t) => t.step.method === "GET" && t.targetStatus < 300 && t.targetRecord && typeof t.targetRecord === "object" && !Array.isArray(t.targetRecord) && t.step.path.split("?")[0].replace(/^\//, "").split("/").filter(Boolean).length === 2).flatMap((t) => Object.keys(t.targetRecord)));
  const createHidden = [];
  for (const f of sentFields) {
    if (returned.has(f) || !fields.some((fl) => fl.name === f) || claimed.has(f)) continue;
    if (detailReturned.has(f)) createHidden.push(f);                                                        // absent from create, present on detail → projected
    else push({ type: "not-returned", target: f, evidence: "sent but absent from every response" });
  }
  if (createHidden.length) behaviors.push({ type: "create-projection", target: "__create__", hidden: createHidden, evidence: `create response omits {${createHidden.join(",")}} (returned on detail)` });

  // 3b. CONDITIONAL-FIELD presence — a field returned ONLY when another field holds a value (salePrice
  // present only when onSale=true). Present in some creates, absent in others, presence explained by a
  // gate field's value (disjoint present-vs-absent value sets). Orthogonal to the field's own value rule.
  const gateFields = [...new Set([...fields.filter((f) => f.enum?.length || /bool/.test(String(f.type || ""))).map((f) => f.name), ...enumNames0])];
  for (const f of [...new Set(fields.map((fl) => fl.name))]) {
    const present = ok.filter((t) => f in t.targetRecord), absent = ok.filter((t) => !(f in t.targetRecord));
    if (present.length < 2 || absent.length < 2) continue;
    for (const g of gateFields) {
      if (g === f) continue;
      const vp = new Set(present.map((t) => String(t.targetRecord[g]))), va = new Set(absent.map((t) => String(t.targetRecord[g])));
      if (vp.size === 1 && ![...vp].some((v) => va.has(v)) && !behaviors.some((b) => b.type === "conditional-field" && b.target === f)) { behaviors.push({ type: "conditional-field", target: f, whenField: g, whenValue: present[0].targetRecord[g], evidence: `${f} present only when ${g}=${JSON.stringify(present[0].targetRecord[g])}` }); break; }
    }
  }

  // 4. uniqueness — duplicate create rejected (which field to be narrowed by the falsifier)
  if (divergences.some((d) => d.family === "duplicate" && d.kind === "status" && d.targetStatus === 409)) {
    const ef = fields.find((f) => f.type === "email" || /email/i.test(f.name));
    if (ef) behaviors.push({ type: "uniqueness", target: ef.name, evidence: "duplicate create → 409", needsNarrowing: true });
  }

  // 5. cap existence — boundary value rejected (exact value recovered by binary search in the controller)
  for (const d of divergences.filter((x) => x.family === "boundary" && x.kind === "status" && [422, 400].includes(x.targetStatus))) {
    const f = d.scenarioTarget; if (!f) continue;
    const direction = Number(d.sent?.[f]) < 0 ? "min" : "max";
    if (!behaviors.some((b) => b.type === "rejected-value" && b.target === f && b.direction === direction)) behaviors.push({ type: "rejected-value", target: f, direction, evidence: `${f}=${d.sent?.[f]} rejected ${d.targetStatus}`, needsBoundary: true });
  }
  // 5b. string maxLength cap — an over-long string rejected (exact length recovered by binary search)
  for (const d of divergences.filter((x) => x.family === "boundary-str" && x.kind === "status" && [422, 400].includes(x.targetStatus))) {
    const f = d.scenarioTarget; if (!f) continue;
    if (!behaviors.some((b) => b.type === "rejected-value" && b.target === f)) behaviors.push({ type: "rejected-value", target: f, direction: "maxLength", kind: "length", evidence: `${f} over-long rejected ${d.targetStatus}`, needsBoundary: true });
  }
  // 5c. min-length / pattern — an INVALID (short or malformed) string rejected. Short-rejected ⇒ likely a
  // min-length (recover the exact min); malformed-only ⇒ a format/pattern rule (recovered/flagged in falsify).
  const invRej = divergences.filter((x) => x.family === "invalid" && x.kind === "status" && [422, 400].includes(x.targetStatus) && x.scenarioTarget);
  for (const f of [...new Set(invRej.map((d) => d.scenarioTarget))]) {
    if (behaviors.some((b) => b.type === "rejected-value" && b.target === f)) continue; // already has a cap
    const shortRej = invRej.some((d) => d.scenarioTarget === f && d.scenarioKind === "short");
    behaviors.push({ type: "rejected-value", target: f, direction: shortRej ? "minLength" : "pattern", kind: shortRej ? "length-min" : "pattern", evidence: `invalid ${f} rejected`, needsBoundary: true });
  }

  // 5d. numeric STEP/multiple — a honored field where only MULTIPLES of k are accepted (non-multiples
  // were rejected, so they never appear in the accepted set → gcd of accepted values reveals k).
  const gcd = (a, b) => (b ? gcd(b, a % b) : Math.abs(a));
  for (const f of numNames) {
    if (behaviors.some((b) => b.target === f)) continue;
    const vals = ok.filter((t) => t.sent?.[f] != null && Number.isInteger(Number(t.sent[f])) && Number(t.sent[f]) !== 0 && String(t.targetRecord[f]) === String(t.sent[f])).map((t) => Number(t.sent[f]));
    if (vals.length < 4) continue;
    const k = vals.reduce((a, b) => gcd(a, b));
    if (k > 1) behaviors.push({ type: "rejected-value", target: f, direction: "step", kind: "step", value: k, evidence: `${f} accepted values all multiples of ${k}`, needsStepCheck: true });
  }

  // 5e. CROSS-FIELD ordering — swapping a comparable pair (breaking the sample order) is rejected ⇒ the
  // larger-in-the-sample field must stay > (or >=) the smaller. `equal` rejection ⇒ STRICT (>).
  const sample = resource.validSample || {};
  const crossPairs = [...new Set(divergences.filter((x) => x.family === "cross" && x.kind === "status" && x.scenarioMode === "swap" && [422, 400].includes(x.targetStatus) && x.scenarioPair).map((x) => x.scenarioPair.join("|")))];
  for (const key of crossPairs) {
    const [a, b] = key.split("|");
    const bigger = Number.isFinite(Number(sample[a])) ? (Number(sample[a]) > Number(sample[b]) ? a : b) : (String(sample[a]) > String(sample[b]) ? a : b);
    const smaller = bigger === a ? b : a;
    const eqRej = divergences.some((x) => x.family === "cross" && x.kind === "status" && x.scenarioMode === "equal" && [422, 400].includes(x.targetStatus) && x.scenarioPair && x.scenarioPair.join("|") === key);
    if (!behaviors.some((bh) => bh.type === "cross-field" && bh.left === bigger && bh.right === smaller)) behaviors.push({ type: "cross-field", left: bigger, right: smaller, op: eqRej ? ">" : ">=", target: bigger, evidence: `${bigger} must be ${eqRej ? ">" : ">="} ${smaller}` });
  }

  // 6. illegal-transition — a PUT state change rejected (from→to parsed from the error or the scenario)
  for (const d of divergences.filter((x) => x.kind === "status" && x.op?.method === "PUT" && x.targetStatus === 422)) {
    const field = d.op?.body ? Object.keys(d.op.body)[0] : "status";
    const m = String(d.targetError || "").match(/(\w+)\s*(?:→|->|to)\s*(\w+)/);
    const from = m?.[1], to = m?.[2] || d.scenarioTo;
    if (from && to && !behaviors.some((b) => b.type === "illegal-transition" && b.from === from && b.to === to)) behaviors.push({ type: "illegal-transition", target: field, from, to, evidence: `${from}→${to} rejected 422` });
  }

  // 6b. conditional-required — omitting an optional field is rejected ONLY under a specific enum value
  // (a cross-field rule invisible to single-field probing). Conditional iff the SAME omission is OK
  // under another value of the same field (else it's unconditionally required, not conditional).
  const condFail = divergences.filter((d) => d.family === "conditional" && d.kind === "status" && [422, 400].includes(d.targetStatus) && d.scenarioCond);
  for (const d of condFail) {
    const { enumField, enumValue, omitted } = d.scenarioCond;
    const alsoFailsElsewhere = condFail.some((x) => x.scenarioCond.omitted === omitted && x.scenarioCond.enumField === enumField && x.scenarioCond.enumValue !== enumValue);
    if (!alsoFailsElsewhere && !behaviors.some((b) => b.type === "conditional-required" && b.target === omitted && b.whenValue === enumValue)) {
      behaviors.push({ type: "conditional-required", target: omitted, whenField: enumField, whenValue: enumValue, evidence: `${omitted} required when ${enumField}=${enumValue} (optional otherwise)` });
    }
  }

  // 7. delete-guard — DELETE rejected in a state, WITH a control that a plain delete (initial state)
  // SUCCEEDS. If plain delete already fails (e.g. 405 no DELETE support), it's not a state guard.
  const plainDeleteOk = traces.some((t) => t.family === "delete" && t.step.method === "DELETE" && t.targetStatus < 300);
  for (const d of divergences.filter((x) => x.family === "delete-guarded" && x.kind === "status" && x.op?.method === "DELETE" && [400, 403, 409, 422].includes(x.targetStatus))) {
    if (!plainDeleteOk) continue;
    const ef = fields.find((f) => f.enum?.length);
    if (ef && !behaviors.some((b) => b.type === "delete-guard")) { behaviors.push({ type: "delete-guard", target: ef.name, guardedFrom: d.scenarioTo, evidence: `delete rejected ${d.targetStatus} when ${ef.name}=${d.scenarioTo}; plain delete succeeds` }); }
  }

  // 7a. SOFT-DELETE — DELETE that KEEPS the record: the readback GET is still 200 (hard delete → 404),
  // usually flipping a marker (deleted:true). The delete family is a POST→DELETE→GET triple.
  const dTr = traces.filter((t) => t.family === "delete");
  for (let i = 0; i + 2 < dTr.length; i += 3) {
    const [post, del, get] = [dTr[i], dTr[i + 1], dTr[i + 2]];
    if (del.step.method !== "DELETE" || get.step.method !== "GET" || del.targetStatus >= 300) continue;
    if (get.targetStatus < 300 && get.targetRecord && typeof get.targetRecord === "object" && !Array.isArray(get.targetRecord)) {
      const marker = Object.keys(get.targetRecord).find((k) => !/^(id|_id|uuid|pk)$/i.test(k) && String(get.targetRecord[k]) !== String(post.targetRecord?.[k]));
      behaviors.push({ type: "soft-delete", markerField: marker || null, markerValue: marker ? get.targetRecord[marker] : null, evidence: marker ? `DELETE sets ${marker}=${JSON.stringify(get.targetRecord[marker])}; record persists (GET still 200)` : "record persists after DELETE (GET still 200)" });
    }
    break;
  }

  // 7b. IMMUTABLE-on-update — the write-side mirror of POST-field classification. Each `update` scenario is a
  // POST→PUT(one field)→GET triple (3 consecutive traces); a field whose PUT-sent value is NOT reflected AND
  // whose readback stayed the CREATED value ⇒ immutable-after-create. Guard on a SUCCESSFUL PUT so a rejected
  // partial PUT (full-replace 400) or an unsupported PUT (405) isn't misread as immutability.
  const computedDeps = behaviors.filter((b) => b.type === "computed").map((b) => ({ target: b.target, deps: specDeps(b.spec) }));
  const upTraces = traces.filter((t) => t.family === "update");
  for (let i = 0; i + 2 < upTraces.length; i += 3) {
    const [post, put, get] = [upTraces[i], upTraces[i + 1], upTraces[i + 2]];
    if (post.step.method !== "POST" || put.step.method !== "PUT" || get.step.method !== "GET") continue;
    if (put.targetStatus >= 300 || get.targetStatus >= 300) continue; // only a SUCCESSFUL update tells us about mutability
    const f = Object.keys(put.step.body || {})[0]; if (!f) continue;
    const created = post.targetRecord?.[f], sentNew = put.step.body[f], readback = get.targetRecord?.[f];
    if (created != null && String(readback) === String(created) && String(readback) !== String(sentNew) && !behaviors.some((b) => b.type === "immutable" && b.target === f)) {
      behaviors.push({ type: "immutable", target: f, evidence: `PUT ${f}=${JSON.stringify(sentNew)} not applied; readback stayed ${JSON.stringify(readback)}` });
    }
    // FROZEN-on-update — an input `f` genuinely CHANGED, but a computed field that depends on it did NOT
    // re-derive (readback == created) ⇒ the computed is frozen after create (snapshot semantics).
    if (String(readback) !== String(created)) for (const c of computedDeps) {
      if (c.deps.includes(f) && post.targetRecord?.[c.target] != null && String(get.targetRecord?.[c.target]) === String(post.targetRecord?.[c.target]) && !behaviors.some((b) => b.type === "frozen" && b.target === c.target)) {
        behaviors.push({ type: "frozen", target: c.target, evidence: `${c.target} not recomputed when ${f} changed on update (frozen after create)` });
      }
    }
  }

  // 8. LIST-QUERY — recover COLLECTION semantics (pagination / offset / sort / filter). Every GET in the
  // list-query scenario ran on ONE store state, so baseline-vs-param on the TARGET is a controlled diff:
  // ?limit=2 → exactly 2 (< L) ⇒ limit; ?offset=2 → L-2 ⇒ offset; ?sort=f → same L but ascending-by-f and
  // reordered ⇒ sort; ?field=v → a nonempty proper subset all matching ⇒ filter. First winning convention
  // name per kind wins (unknown params are ignored by the server → return L → no match).
  const lqGets = traces.filter((t) => t.family === "list-query" && t.step.method === "GET" && Array.isArray(t.targetRecord) && t.targetStatus < 300);
  const lqBase = lqGets.find((t) => t.step.q?.kind === "baseline");
  if (lqBase) {
    const L = lqBase.targetRecord.length;
    // LIST-ENVELOPE — the target wraps its list as {arrayKey:[…], countKey:N} instead of a bare array →
    // recover the shape so the clone's list response matches (a bare-array model vs enveloped target diverges).
    const raw = lqBase.targetRaw;
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const arrayKey = Object.keys(raw).find((k) => Array.isArray(raw[k]));
      if (arrayKey) {
        // classify EVERY scalar meta sibling so the clone reproduces the full envelope (not just the count):
        // count-filtered (drops to the subset under a filter) vs count-total (stays the FULL store count),
        // hasMore (a boolean that FLIPS when paginated), else a constant. A count key is ambiguous at baseline
        // (matches==full); a filter probe disambiguates the semantic.
        const limProbe = lqGets.find((t) => t.step.q?.kind === "limit" && t.targetRaw && typeof t.targetRaw === "object" && t.targetRecord.length < L);
        const filtProbe = lqGets.find((t) => t.step.q?.kind === "filter" && t.targetRaw && typeof t.targetRaw === "object" && t.targetRecord.length < L);
        const meta = Object.keys(raw).filter((k) => k !== arrayKey && (raw[k] == null || typeof raw[k] !== "object")).map((k) => {
          const bv = raw[k];
          if (typeof bv === "number" && bv === L) { const cv = filtProbe?.targetRaw[k]; if (cv === L) return { key: k, kind: "count-total" }; if (cv === filtProbe?.targetRecord.length) return { key: k, kind: "count" }; return { key: k, kind: "count" }; }
          if (typeof bv === "boolean" && limProbe && limProbe.targetRaw[k] !== bv) return { key: k, kind: "hasMore" };
          return { key: k, kind: "const", value: bv };
        });
        behaviors.push({ type: "list-envelope", target: "__list__", arrayKey, meta, evidence: `list wrapped as {${arrayKey}:[…]${meta.length ? ", " + meta.map((m) => m.key + ":" + m.kind).join("/") : ""}}` });
      }
    }
    // LIST-COUNT-HEADER — the list total lives in a response HEADER (X-Total-Count), not the body.
    if (lqBase.targetHeaders) { const ch = Object.entries(lqBase.targetHeaders).find(([k, v]) => /count|total/i.test(k) && Number(v) === L && L >= 1); if (ch) behaviors.push({ type: "list-count-header", name: ch[0], evidence: `list total in header ${ch[0]}=${L}` }); }

    // LIST-PROJECTION — the list VIEW returns a STRICT SUBSET of the full record's fields (detail projects
    // more). Compare the list item's keys to the union of keys in full records — EXCLUDING conditional-field
    // targets (a field legitimately absent per-record isn't a uniform projection; else it fires spuriously).
    if (L > 0) {
      const condT = new Set(behaviors.filter((b) => b.type === "conditional-field").map((b) => b.target));
      const listKeys = new Set(Object.keys(lqBase.targetRecord[0] || {}).filter((k) => !condT.has(k)));
      const fullKeys = new Set(ok.flatMap((t) => Object.keys(t.targetRecord)).filter((k) => !condT.has(k)));
      if (fullKeys.size > listKeys.size && [...listKeys].every((k) => fullKeys.has(k))) behaviors.push({ type: "list-projection", target: "__list__", fields: [...listKeys], evidence: `list view returns {${[...listKeys].join(",")}} of {${[...fullKeys].join(",")}}` });
    }
    const seqOf = (arr, f) => arr.map((r) => r?.[f]);
    const cmpV = (a, b) => (Number.isFinite(Number(a)) && Number.isFinite(Number(b)) ? Number(a) - Number(b) : String(a) > String(b) ? 1 : String(a) < String(b) ? -1 : 0);
    const asc = (xs) => [...xs].sort(cmpV);
    const idA = (arr) => { let p = -Infinity; for (const r of arr) { const v = Number(r?.id ?? r?._id ?? r?.uuid ?? r?.pk); if (!Number.isFinite(v) || v < p) return false; p = v; } return true; };
    const monoDir = (xs) => { if (xs.some((v) => v == null)) return null; const a = String(xs) === String(asc(xs)), d = String(xs) === String([...asc(xs)].reverse()); const allEq = new Set(xs.map(String)).size <= 1; return allEq ? null : a ? "asc" : d ? "desc" : null; };
    const seen = new Set();
    for (const t of lqGets) {
      const q = t.step.q; if (!q || q.kind === "baseline") continue;
      const arr = t.targetRecord, len = arr.length;
      if (q.kind === "limit" && !seen.has("limit") && L > q.value && len === q.value) { behaviors.push({ type: "pagination", subtype: "limit", target: "__list__", param: q.param, value: q.value, evidence: `?${q.param}=${q.value} → ${len} of ${L}` }); seen.add("limit"); }
      else if (q.kind === "offset" && !seen.has("offset") && L > q.value && len === L - q.value) { behaviors.push({ type: "pagination", subtype: "offset", target: "__list__", param: q.param, evidence: `?${q.param}=${q.value} → ${len} (= ${L}-${q.value})` }); seen.add("offset"); }
      else if (q.kind === "sort" && !seen.has("sort") && len === L && L >= 2) { const got = seqOf(arr, q.field); if (String(got) === String(asc(got)) && String(got) !== String(seqOf(lqBase.targetRecord, q.field))) { behaviors.push({ type: "list-sort", target: "__list__", param: q.param, field: q.field, evidence: `?${q.param}=${q.field} → ascending by ${q.field}` }); seen.add("sort"); } }
      else if (q.kind === "sort-desc" && len === L && L >= 2) { const got = seqOf(arr, q.field), nonIncr = got.every((v, i) => i === 0 || cmpV(got[i - 1], v) >= 0); if (nonIncr && new Set(got.map(String)).size > 1 && String(got) !== String(seqOf(lqBase.targetRecord, q.field))) { let sb = behaviors.find((b) => b.type === "list-sort" && b.param === q.param); if (!sb) { sb = { type: "list-sort", target: "__list__", param: q.param, field: q.field, evidence: `?${q.param} desc via ${q.orderParam}` }; behaviors.push(sb); } sb.orderParam = q.orderParam; } }
      else if (q.kind === "sort-multi" && len === L && L >= 2) { const [f1, f2] = q.fields; const sortedKey = [...arr].sort((a, b) => cmpV(a?.[f1], b?.[f1]) || cmpV(a?.[f2], b?.[f2])).map((r) => `${r?.[f1]}|${r?.[f2]}`); if (String(arr.map((r) => `${r?.[f1]}|${r?.[f2]}`)) === String(sortedKey) && String(seqOf(arr, f1)) !== String(seqOf(lqBase.targetRecord, f1))) { let sb = behaviors.find((b) => b.type === "list-sort" && b.param === q.param); if (!sb) behaviors.push({ type: "list-sort", target: "__list__", param: q.param, field: f1, multi: true, evidence: `?${q.param}=a,b → multi-field sort` }); else sb.multi = true; } }
      else if (q.kind === "filter" && len > 0 && len < L && arr.every((r) => String(r?.[q.field]) === q.value) && !behaviors.some((b) => b.type === "list-filter" && b.field === q.field)) { behaviors.push({ type: "list-filter", target: "__list__", param: q.param, field: q.field, evidence: `?${q.param}=${q.value} → subset, all matching` }); }
      else if (q.kind === "search" && len > 0 && len < L && arr.every((r) => String(r?.[q.field]).includes(q.value)) && arr.some((r) => String(r?.[q.field]) !== q.value) && !seen.has("search")) { behaviors.push({ type: "list-search", target: "__list__", param: q.param, field: q.field, evidence: `?${q.param}=${q.value} → subset, all CONTAIN (≠ equal) → substring search` }); seen.add("search"); }
      else if (q.kind === "cursor" && len > 0 && arr.every((r) => Number(r?.id ?? r?._id ?? r?.uuid ?? r?.pk) > q.value) && String(seqOf(arr, "id")) !== String(seqOf(lqBase.targetRecord, "id")) && !behaviors.some((b) => b.type === "pagination" && b.subtype === "cursor")) { behaviors.push({ type: "pagination", subtype: "cursor", target: "__list__", param: q.param, evidence: `?${q.param}=N → records with id > N (keyset cursor)` }); if (L === len && !behaviors.some((b) => b.type === "pagination" && b.subtype === "default-limit")) behaviors.push({ type: "pagination", subtype: "default-limit", target: "__list__", value: len, evidence: `hard page size ${len} (baseline & cursor page both cap at ${len})` }); } // detect by ADVANCEMENT past baseline (a hard page size defeats len<L); infer page size from the capped page
      else if (q.kind === "range-min" && len > 0 && len < L && arr.every((r) => Number(r?.[q.field]) >= q.value) && !behaviors.some((b) => b.type === "range-filter" && b.field === q.field && b.bound === "min")) { behaviors.push({ type: "range-filter", target: "__list__", field: q.field, param: q.minParam, bound: "min", evidence: `?${q.minParam}=v → ${q.field} >= v` }); }
      else if (q.kind === "range-max" && len > 0 && len < L && arr.every((r) => Number(r?.[q.field]) <= q.value) && !behaviors.some((b) => b.type === "range-filter" && b.field === q.field && b.bound === "max")) { behaviors.push({ type: "range-filter", target: "__list__", field: q.field, param: q.maxParam, bound: "max", evidence: `?${q.maxParam}=v → ${q.field} <= v` }); }
      else if (q.kind === "in" && len > 0 && len < L && arr.every((r) => q.values.includes(String(r?.[q.field]))) && q.values.every((v) => arr.some((r) => String(r?.[q.field]) === v))) { const ex = behaviors.find((b) => b.type === "list-filter" && b.field === q.field); if (ex) ex.multi = true; else behaviors.push({ type: "list-filter", target: "__list__", param: q.param, field: q.field, multi: true, evidence: `?${q.param}=a,b → IN (comma-split)` }); }
      else if (q.kind === "fop" && len > 0 && len < L && !behaviors.some((b) => b.type === "list-filter" && b.field === q.field && (b.op || "eq") === q.op)) {
        const okOp = q.op === "gt" ? arr.every((r) => Number(r?.[q.field]) > q.value)
          : q.op === "lt" ? arr.every((r) => Number(r?.[q.field]) < q.value)
          : q.op === "ne" ? arr.every((r) => String(r?.[q.field]) !== q.value)
          : q.op === "prefix" ? arr.every((r) => String(r?.[q.field]).startsWith(q.value))
          : q.op === "ci-eq" ? (arr.every((r) => String(r?.[q.field]).toLowerCase() === q.value.toLowerCase()) && arr.some((r) => String(r?.[q.field]) !== q.value.toUpperCase()))
          : q.op === "eq" ? arr.every((r) => String(r?.[q.field]) === q.value)
          : false;
        if (okOp) { if (q.op === "ci-eq") { const i = behaviors.findIndex((b) => b.type === "list-filter" && b.field === q.field && (b.op || "eq") === "eq"); if (i >= 0) behaviors.splice(i, 1); } behaviors.push({ type: "list-filter", target: "__list__", param: q.param, field: q.field, op: q.op, evidence: `?${q.param} → ${q.op} on ${q.field}` }); }
      }
    }
    // PAGE-NUMBER pagination — ?page=1 → first K items, ?page=2 → the NEXT K (disjoint), K < L. Distinct
    // from offset (page N skips (N-1)*K, not N). Recover the page size K from ?page=1's length.
    const pageBy = {}; for (const t of lqGets.filter((t) => t.step.q?.kind === "page")) (pageBy[t.step.q.param] ||= {})[t.step.q.page] = t.targetRecord;
    const idK = (r) => r?.id ?? r?._id ?? r?.uuid ?? r?.pk;
    for (const [param, pg] of Object.entries(pageBy)) {
      const p1 = pg[1], p2 = pg[2], base = lqBase.targetRecord; if (!p1 || !p2) continue; const K = p1.length;
      if (K > 0 && K < L && p2.length > 0 && String(p1.map(idK)) === String(base.slice(0, K).map(idK)) && String(p2.map(idK)) === String(base.slice(K, 2 * K).map(idK)) && !behaviors.some((b) => b.type === "pagination" && b.subtype === "page")) { behaviors.push({ type: "pagination", subtype: "page", target: "__list__", param, size: K, evidence: `?${param}=N → page N of size ${K}` }); break; }
    }
    // DEFAULT page size (L): an unparam'd list capped below what a big ?limit returns
    const bigMax = Math.max(L, ...lqGets.filter((t) => t.step.q?.kind === "limit-big").map((t) => t.targetRecord.length));
    if (bigMax > L && L >= 1) behaviors.push({ type: "pagination", subtype: "default-limit", target: "__list__", value: L, evidence: `unparam'd list caps at ${L}; a large ?limit returns up to ${bigMax}` });
    // DEFAULT order (L): the baseline is REORDERED from insertion (ids not ascending) AND monotonic in a data field
    if (L >= 4 && !idA(lqBase.targetRecord)) {
      for (const f of [...numNames, ...strNames0]) { const dir = monoDir(seqOf(lqBase.targetRecord, f)); if (dir) { behaviors.push({ type: "list-default-sort", target: "__list__", field: f, dir, evidence: `default list ordered ${dir} by ${f} (baseline reordered from insertion)` }); break; } }
    }
  }

  return behaviors;
}
