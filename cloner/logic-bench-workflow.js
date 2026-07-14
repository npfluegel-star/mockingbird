// LOGIC-INFERENCE ACCURACY BENCHMARK — live run (for the Workflow tool). For each ground-truth twin:
// an INFER agent predicts the hidden business logic from the CONTRACT ONLY (never the answer); an
// independent JUDGE agent matches predictions to the held-out ground truth. We score recall (of the
// real logic, how much was found) and precision (of the predictions, how much is real / how much is
// hallucinated). This is the measurement that tells us whether the "functional scaffold" is trustworthy.
//
// Invoke: Workflow({ scriptPath: "cloner/logic-bench-workflow.js", args: { twins: <TWINS from
// cloner/lib/logic-benchmark.js> } })  — pass the twins array (contract + hidden) as args.

export const meta = {
  name: "logic-benchmark",
  description: "Measure outside-in logic-inference accuracy: infer from contract, judge vs ground truth, score recall/precision",
  phases: [
    { title: "Infer", detail: "predict hidden logic from the contract ONLY (one agent per twin)" },
    { title: "Judge", detail: "independently match predictions to held-out ground truth" },
  ],
};

const PRED = { type: "object", required: ["predictions"], properties: { predictions: { type: "array", items: { type: "object", required: ["type", "target", "claim"], properties: { type: { type: "string" }, target: { type: "string" }, claim: { type: "string" } } } } } };
const MATCH = { type: "object", required: ["matches"], properties: {
  matches: { type: "array", items: { type: "object", required: ["pred", "gt"], properties: { pred: { type: "number" }, gt: { type: "string" } } } },
  hallucinations: { type: "array", items: { type: "number" } }, // prediction indices the judge deems clearly false (e.g. logic for a field that has none)
} };

// pure-JS metrics (mirror of cloner/lib/logic-benchmark.js:computeMetrics — Workflow scripts can't import)
function computeMetrics(groundTruth, predictions, matches, hallucinationIdx = []) {
  const gtById = Object.fromEntries(groundTruth.map((g) => [g.id, g]));
  const foundGt = new Set(matches.map((m) => m.gt).filter((id) => gtById[id]));
  const correctPreds = new Set(matches.map((m) => m.pred));
  const inferable = groundTruth.filter((g) => g.inferable !== false);
  const foundInferable = [...foundGt].filter((id) => gtById[id].inferable !== false);
  const n = predictions.length;
  const r = (x) => Math.round(x * 1000) / 1000;
  return {
    groundTruthCount: groundTruth.length, inferableCount: inferable.length, predictionCount: n, found: foundGt.size,
    recallAll: groundTruth.length ? r(foundGt.size / groundTruth.length) : 0,
    recallInferable: inferable.length ? r(foundInferable.length / inferable.length) : 0,
    precision: n ? r(correctPreds.size / n) : 0,
    hallucinations: hallucinationIdx.length, // judge-flagged false predictions
    unmatched: n - correctPreds.size,
  };
}

// args may arrive as an object OR a JSON string depending on the caller — accept both
const A = typeof args === "string" ? (() => { try { return JSON.parse(args); } catch { return {}; } })() : (args || {});
const twins = A.twins || [];
if (!twins.length) throw new Error("logic-benchmark needs args.twins (the TWINS array from cloner/lib/logic-benchmark.js)");

// ── Infer: contract ONLY (the ground truth is withheld) ────────────────────────────────────────────
phase("Infer");
const inferred = await parallel(twins.map((twin) => () =>
  agent(
    `You are reverse-engineering an API from its recovered CONTRACT alone. Resource "${twin.contract.name}" (${twin.contract.path}) has fields: ${JSON.stringify(twin.contract.fields)}. That is ALL you can observe — the response shapes and validation. Predict the NON-OBSERVABLE server-side business logic behind create/update/delete: forced defaults, state transitions, server-computed fields, uniqueness constraints, delete guards, transforms (e.g. hashing), and side-effects. Predict CONSERVATIVELY — only logic you're genuinely confident a real server implements; do NOT pad with speculation, and do NOT invent logic for fields that are plainly just stored data. Return { predictions: [{ type, target(field or "-"), claim }] }.`,
    { label: `infer:${twin.name}`, phase: "Infer", schema: PRED },
  ).then((r) => ({ twin, predictions: r.predictions || [] })),
));

// ── Judge: match predictions to the held-out ground truth (independent agent) ──────────────────────
phase("Judge");
const scored = await parallel(inferred.filter(Boolean).map(({ twin, predictions }) => () =>
  agent(
    `Score an API-logic inference against GROUND TRUTH. Ground-truth hidden behaviors (id → description): ${JSON.stringify(twin.hidden.map((h) => ({ id: h.id, target: h.target, desc: h.desc })))}. The model's predictions (by index): ${JSON.stringify(predictions.map((p, i) => ({ i, type: p.type, target: p.target, claim: p.claim })))}. For each prediction that GENUINELY captures a ground-truth behavior (same mechanism + target — be strict, no partial credit for vague overlaps), emit { pred: <index>, gt: <ground-truth id> }; at most one prediction per gt id (the best match). Separately, list the indices of predictions that are CLEARLY FALSE for this contract (e.g. inventing logic for a field that has none) in "hallucinations". Return { matches, hallucinations }.`,
    { label: `judge:${twin.name}`, phase: "Judge", schema: MATCH, effort: "high" },
  ).then((j) => ({ name: twin.name, predictions, matches: j.matches || [], hallucinationIdx: j.hallucinations || [], metrics: computeMetrics(twin.hidden, predictions, j.matches || [], j.hallucinations || []) })),
));

// ── Aggregate ──────────────────────────────────────────────────────────────────────────────────────
const rows = scored.filter(Boolean);
const avg = (k) => Math.round((rows.reduce((s, r) => s + r.metrics[k], 0) / rows.length) * 1000) / 1000;
const summary = {
  twins: rows.length,
  recallInferable: avg("recallInferable"), // of the logic a contract COULD hint, how much was found
  recallAll: avg("recallAll"), // honest ceiling: includes unhintable behaviors
  precision: avg("precision"), // of predictions, how much maps to real logic
  hallucinationsTotal: rows.reduce((s, r) => s + r.metrics.hallucinations, 0),
};
for (const r of rows) log(`${r.name}: recall(inferable)=${r.metrics.recallInferable} precision=${r.metrics.precision} found ${r.metrics.found}/${r.metrics.groundTruthCount} halluc=${r.metrics.hallucinations}`);
log(`BENCHMARK: recall(inferable)=${summary.recallInferable} recall(all)=${summary.recallAll} precision=${summary.precision} hallucinations=${summary.hallucinationsTotal}`);
return { summary, perTwin: rows };
