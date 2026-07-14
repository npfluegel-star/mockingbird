// LOGIC INFERENCE (Leg 4, the research layer) — the contract + recovered behavior tell us the SHAPE
// and RULES, but not the intent behind an endpoint. inferLogic reads every recovered signal (fields,
// rules, state machines, side-effects, relationships) and proposes the likely business logic as a
// best-guess FUNCTIONAL SCAFFOLD: heuristics by default (deterministic, zero-dep), optionally enriched
// by an injected LLM. Honest by construction — every item is a labelled HYPOTHESIS, not a claim.

const has = (r, re) => (r.fields || []).find((f) => re.test(f.name));
const names = (r) => (r.fields || []).map((f) => f.name);

// deterministic heuristics: from field names + recovered rules/behavior → likely intent
function heuristics(r, allResources) {
  const H = [];
  const purpose = [];
  for (const f of r.fields || []) {
    if (f.transitions) { const g = Object.entries(f.transitions).map(([k, v]) => `${k}→{${v.join("|")}}`).join(", "); H.push({ kind: "state-machine", detail: `\`${f.name}\` is a workflow: ${g}. On each change, likely emit an event / notify / run side-effects. (Enforced.)` }); purpose.push("workflow"); }
    if (f.aggregate) H.push({ kind: "rollup", detail: `\`${f.name}\` = ${f.aggregate.fn} over \`${f.aggregate.child}\` — a live rollup, computed on read.` });
    if (f.computed) H.push({ kind: "derived", detail: `\`${f.name}\` is derived from \`${f.computed.from}\` via ${f.computed.transform}().` });
    if (f.foreignKey) H.push({ kind: "relationship", detail: `belongs to \`${f.foreignKey.resource}\` (FK \`${f.name}\`) — enforce existence; consider cascade + authorization by owner.` });
    if (f.unique) H.push({ kind: "natural-key", detail: `\`${f.name}\` is unique — likely a natural key / dedupe target; conflicts should 409.` });
  }
  for (const se of r.sideEffects || []) if (se.on === "delete") H.push({ kind: "cascade", detail: `deleting a ${r.name} removes its \`${se.child}\` (composition/ownership). (Enforced.)` });
  // domain guesses from name shapes
  if (has(r, /password|passwd/i) && (has(r, /email/i) || has(r, /user(name)?/i))) { H.push({ kind: "auth", detail: "registration/auth resource — hash the password on write, never return it, issue a session/token on create." }); purpose.push("auth/identity"); }
  if (has(r, /^(price|total|amount|subtotal|cost)$/i) && (r.fields || []).some((f) => f.foreignKey || f.aggregate)) { H.push({ kind: "money", detail: "monetary total near a relationship — likely summed from line items; recompute server-side, don't trust the client's number." }); purpose.push("commerce"); }
  if (has(r, /stock|inventory|quantity|qty/i)) { H.push({ kind: "inventory", detail: "inventory-bearing — decrement on order/checkout, block below zero, watch for race conditions." }); purpose.push("inventory"); }
  if (has(r, /status|state/i) && !(r.fields || []).some((f) => f.transitions)) H.push({ kind: "status", detail: "has a status field but no transitions were probed — likely a state machine; confirm the legal moves on an owned instance." });
  const guessedPurpose = purpose[0] || (r.fields || []).length > 6 ? "a core domain entity" : "a simple resource";
  return { resource: r.name, path: r.path, purpose: guessedPurpose, fields: names(r), hypotheses: H };
}

// rules → per-resource logic hypotheses (deterministic, sync — the default path)
export function inferLogicHeuristic(rules) {
  const resources = rules.resources || [];
  return resources.map((r) => heuristics(r, resources));
}

// rules → per-resource logic hypotheses. Pass `{ llm }` (async prompt→text) to enrich each one.
export async function inferLogic(rules, { llm } = {}) {
  const resources = rules.resources || [];
  const out = [];
  for (const r of resources) {
    const base = heuristics(r, resources);
    if (llm) {
      const prompt = `You are reverse-engineering an API from its recovered contract. Resource "${r.name}" (path ${r.path}) has fields: ${JSON.stringify((r.fields || []).map((f) => ({ name: f.name, type: f.type, required: !!f.required, enum: f.enum, transitions: f.transitions, foreignKey: f.foreignKey && f.foreignKey.resource, computed: !!f.computed })))}. Recovered behavior: ${JSON.stringify({ sideEffects: r.sideEffects || [] })}. In 2-4 crisp bullets, infer the LIKELY business logic behind this endpoint that is NOT observable from the outside (what create/update/delete probably DO server-side). Be concrete; hedge honestly. Return plain bullets only.`;
      try { base.llm = (await llm(prompt)).trim(); } catch (e) { base.llm = null; }
    }
    out.push(base);
  }
  return out;
}

// hypotheses → LOGIC.md (the functional-scaffold guide the dev fills in against)
export function genLogicMd(inferences, target = "") {
  const L = [`# ${target || "API"} — inferred logic (best-guess functional scaffold)`, "",
    "The contract + recovered behavior are enforced by the generated code. This file documents the",
    "**inferred business logic** behind each endpoint — the part that isn't observable from outside, so",
    "it's your job to confirm and fill (look for `// TODO` in `routes/`). Every line is a *hypothesis*.", ""];
  for (const r of inferences) {
    L.push(`## \`${r.path}\` — ${r.resource}  _(${r.purpose})_`);
    if (!r.hypotheses.length) L.push("- (no strong signals — a plain CRUD resource by all appearances)");
    for (const h of r.hypotheses) L.push(`- **${h.kind}** — ${h.detail}`);
    if (r.llm) { L.push("", "  _LLM inference:_"); for (const line of r.llm.split("\n")) if (line.trim()) L.push(`  ${line.trim().replace(/^[-*]\s*/, "> ")}`); }
    L.push("");
  }
  return L.join("\n");
}
