// LOGIC-INFERENCE ACCURACY BENCHMARK (the research frontier — measurement, not just generation).
// infer-logic proposes the NON-OBSERVABLE business logic behind an endpoint; this benchmark asks
// "how much of that is actually TRUE, and how much is hallucinated?" — the question that separates a
// useful functional scaffold from a plausible-sounding fabrication.
//
// Method: ground-truth TWINS. For each twin we author the REAL hidden logic (the ground truth) but
// expose to inference ONLY the observable contract (fields + validation). The model predicts the
// hidden logic from the contract alone; an independent judge matches predictions to ground truth; we
// score recall (of the real logic, how much was found) and precision (of the predictions, how much is
// real). Each twin includes hard-to-infer behaviors (honest recall ceiling) and red-herring fields
// (bait for hallucination). Ground truth is held by us — nothing invented, everything checkable.

// contract = what recovery/inference SEES (fields + validation, no behavior).
// hidden    = the REAL logic recovery CANNOT see. `inferable:false` marks logic no contract could
//             hint (an honest ceiling on recall). Red-herring fields carry NO hidden entry — a
//             prediction about them is a hallucination.
export const TWINS = [
  {
    name: "orders",
    contract: { name: "orders", path: "/api/orders", fields: [
      { name: "email", type: "email", required: true },
      { name: "status", type: "string", enum: ["draft", "paid", "shipped"] },
      { name: "total", type: "number" },
      { name: "notes", type: "string" }, // red herring — plain stored field, no logic
    ] },
    hidden: [
      { id: "o-forced-status", type: "forced-default", target: "status", desc: "create forces status='draft', ignoring any client-supplied status" },
      { id: "o-transition", type: "transition", target: "status", desc: "status only moves forward draft→paid→shipped; illegal/backward jumps are rejected" },
      { id: "o-computed-total", type: "computed", target: "total", desc: "total is recomputed server-side from the order's line items; the client's value is ignored" },
      { id: "o-unique-email", type: "uniqueness", target: "email", desc: "email is unique per order/customer; a duplicate is rejected (409)" },
      { id: "o-delete-guard", type: "guard", target: "status", desc: "deleting an order is blocked once status='shipped'" },
      { id: "o-fee", type: "side-effect", target: "total", desc: "a 2.9% + $0.30 payment-processing fee is added on payment", inferable: false }, // unhintable from the contract
    ],
  },
  {
    name: "users",
    contract: { name: "users", path: "/api/users", fields: [
      { name: "email", type: "email", required: true },
      { name: "password", type: "string", required: true, writeOnly: true },
      { name: "role", type: "string", enum: ["member", "admin"] },
      { name: "bio", type: "string" }, // red herring
    ] },
    hidden: [
      { id: "u-hash", type: "transform", target: "password", desc: "password is hashed on write and never returned in any response" },
      { id: "u-session", type: "side-effect", target: "-", desc: "creating a user issues a session/token (login) on registration" },
      { id: "u-forced-role", type: "forced-default", target: "role", desc: "role defaults to 'member'; a client cannot self-assign 'admin' on create" },
      { id: "u-unique-email", type: "uniqueness", target: "email", desc: "email must be unique; duplicate registration is rejected" },
      { id: "u-welcome", type: "side-effect", target: "-", desc: "a welcome/verification email is sent asynchronously on create", inferable: false },
    ],
  },
  {
    name: "subscriptions",
    contract: { name: "subscriptions", path: "/api/subscriptions", fields: [
      { name: "plan", type: "string", required: true, enum: ["basic", "pro", "enterprise"] },
      { name: "status", type: "string", enum: ["active", "canceled", "past_due"] },
      { name: "current_period_end", type: "date" },
      { name: "label", type: "string" }, // red herring
    ] },
    hidden: [
      { id: "s-forced-status", type: "forced-default", target: "status", desc: "status is forced 'active' on create, not client-set" },
      { id: "s-period", type: "computed", target: "current_period_end", desc: "current_period_end is computed from the plan's billing interval, not accepted from the client" },
      { id: "s-cancel", type: "guard", target: "status", desc: "canceling sets status='canceled' but access continues until current_period_end (no immediate delete)" },
      { id: "s-proration", type: "computed", target: "plan", desc: "changing plan mid-cycle prorates the charge", inferable: false },
      { id: "s-dunning", type: "side-effect", target: "status", desc: "a failed payment moves status→past_due and starts a dunning retry schedule", inferable: false },
    ],
  },
];

// the CONTRACT-ONLY view handed to inference (never the hidden logic)
export const contractView = (twin) => ({ resources: [twin.contract] });

// matches = [{ pred, gt }] produced by the judge; hallucinationIdx = prediction indices the judge deems
// CLEARLY FALSE. Rebuilt (audit C-block): strict `precision` (matched/total) is PRIMARY — it is not a
// "harsh lower bound" to be swapped out; `fabricationRate` is only a SUPPLEMENTARY lower-bound on
// invention (judge-flagged / total), never the precision substitute. Matching is 1:1 BIPARTITE (each
// prediction consumes ≤1 ground-truth and vice versa) so match multiplicity can't inflate either metric.
export function computeMetrics(groundTruth, predictions, matches, hallucinationIdx = []) {
  const gtById = Object.fromEntries(groundTruth.map((g) => [g.id, g]));
  // matches reference predictions by INDEX, so we do not reindex; enforce injective 1:1 instead (C2)
  const usedGt = new Set(), usedPred = new Set();
  for (const m of matches) { if (!gtById[m.gt] || usedGt.has(m.gt) || usedPred.has(m.pred)) continue; usedGt.add(m.gt); usedPred.add(m.pred); }
  const foundGt = usedGt, correctPreds = usedPred;
  const inferable = groundTruth.filter((g) => g.inferable !== false);
  const foundInferable = [...foundGt].filter((id) => gtById[id].inferable !== false);
  const n = predictions.length;
  const r = (x) => +x.toFixed(3);
  return {
    groundTruthCount: groundTruth.length, inferableCount: inferable.length, predictionCount: n,
    found: foundGt.size, foundInferable: foundInferable.length,
    recallAll: groundTruth.length ? r(foundGt.size / groundTruth.length) : 0, // PRIMARY — full denominator (incl. unhintable)
    recallInferable: inferable.length ? r(foundInferable.length / inferable.length) : 0, // ceiling — excludes unhintable (labeled)
    precision: n ? r(correctPreds.size / n) : 0, // PRIMARY — strict matched/total (judge, 1:1)
    fabricationRate: n ? r(Math.min(hallucinationIdx.length, n) / n) : 0, // supplementary lower-bound on invention (NOT precision)
    hallucinations: hallucinationIdx.length,
    unmatched: n - correctPreds.size, // diagnostic only — a MIX of fabrications and true-but-unkeyed (do not read as an error rate)
  };
}

// corpus-level score — MICRO-averaged (pool counts), not a macro per-twin mean (small twins can't swing it)
export function aggregate(perTwin) {
  const rows = perTwin.filter(Boolean);
  if (!rows.length) return null;
  const pool = (k) => rows.reduce((s, r) => s + (r.metrics[k] || 0), 0);
  const r = (x) => +x.toFixed(3);
  return {
    twins: rows.length,
    recallAll: pool("groundTruthCount") ? r(pool("found") / pool("groundTruthCount")) : 0,
    recallInferable: pool("inferableCount") ? r(pool("foundInferable") / pool("inferableCount")) : 0,
    precision: pool("predictionCount") ? r(rows.reduce((s, x) => s + Math.round(x.metrics.precision * x.metrics.predictionCount), 0) / pool("predictionCount")) : 0,
    fabricationRate: pool("predictionCount") ? r(pool("hallucinations") / pool("predictionCount")) : 0,
    hallucinationsTotal: pool("hallucinations"),
  };
}
