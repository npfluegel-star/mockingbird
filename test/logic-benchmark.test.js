// The benchmark's SCORING must be correct and deterministic (the LLM inference is scored elsewhere).
import { test } from "node:test";
import assert from "node:assert/strict";
import { TWINS, contractView, computeMetrics, aggregate } from "../cloner/lib/logic-benchmark.js";

test("contractView exposes ONLY the observable contract — never the hidden ground truth", () => {
  const v = contractView(TWINS[0]);
  assert.ok(v.resources[0].fields.length, "fields present");
  assert.ok(!("hidden" in v) && !JSON.stringify(v).includes("forces status"), "hidden logic is not leaked to inference");
});

test("computeMetrics: recall over inferable + all, precision, hallucinations", () => {
  const orders = TWINS.find((t) => t.name === "orders");
  // simulate a run: 4 correct predictions + 1 hallucination (a made-up claim about the `notes` red herring)
  const predictions = [
    { claim: "status forced to draft" }, { claim: "forward-only status transitions" },
    { claim: "total computed from items" }, { claim: "email is unique" },
    { claim: "notes triggers a moderation workflow" }, // hallucination — notes has no hidden logic
  ];
  const matches = [
    { pred: 0, gt: "o-forced-status" }, { pred: 1, gt: "o-transition" },
    { pred: 2, gt: "o-computed-total" }, { pred: 3, gt: "o-unique-email" },
  ];
  const m = computeMetrics(orders.hidden, predictions, matches, [4]); // judge flags pred 4 (notes) as false
  assert.equal(m.groundTruthCount, 6);
  assert.equal(m.inferableCount, 5, "one hidden behavior (the fee) is marked unhintable");
  assert.equal(m.recallInferable, 0.8, "4 of 5 inferable behaviors found");
  assert.equal(m.recallAll, 0.667, "4 of 6 total (honest ceiling incl. the unhintable one)");
  assert.equal(m.precision, 0.8, "strict: 4 of 5 predictions matched");
  assert.equal(m.fabricationRate, 0.2, "1 of 5 predictions judged clearly false");
  assert.equal(m.hallucinations, 1, "the red-herring prediction");
});

test("aggregate MICRO-averages pooled counts (small twins can't swing the corpus score)", () => {
  const per = [
    { metrics: { recallInferable: 0.8, recallAll: 0.667, precision: 0.8, found: 4, foundInferable: 4, groundTruthCount: 6, inferableCount: 5, predictionCount: 5, hallucinations: 1 } },
    { metrics: { recallInferable: 0.6, recallAll: 0.6, precision: 1.0, found: 3, foundInferable: 3, groundTruthCount: 5, inferableCount: 5, predictionCount: 4, hallucinations: 0 } },
  ];
  const a = aggregate(per);
  assert.equal(a.twins, 2);
  assert.equal(a.recallInferable, 0.7, "pooled 7/10, not the macro mean 0.7 (coincidentally equal here)");
  assert.equal(a.recallAll, 0.636, "pooled 7/11 — NOT the macro mean 0.634");
  assert.equal(a.precision, 0.889, "pooled (4+4)/9 — NOT the macro mean 0.9");
  assert.equal(a.hallucinationsTotal, 1);
});

test("every twin has red-herring fields (no hidden entry) and at least one unhintable behavior", () => {
  for (const t of TWINS) {
    const targets = new Set(t.hidden.map((h) => h.target));
    const redHerrings = t.contract.fields.filter((f) => !targets.has(f.name) && !f.required);
    assert.ok(redHerrings.length >= 1, `${t.name} has a red-herring field to bait hallucination`);
    assert.ok(t.hidden.some((h) => h.inferable === false), `${t.name} has an unhintable behavior (recall ceiling)`);
  }
});
