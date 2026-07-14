// Proves each INFLATION CHANNEL the audit identified is closed. If any of these regress, a number in a
// report is lying again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchByTypeTarget, proberAgreement } from "../cloner/lib/external-eval.js";
import { canonical, family, strictKey, CANONICAL_TYPES } from "../cloner/lib/vocab.js";

test("FAM-duplicate predictions do NOT inflate precision (dedup by key)", () => {
  // enumerate emits ignored-input AND transform on the same field; both collapse to server-controlled.
  const ak = [{ id: "t1", type: "ignored-input", target: "total" }];
  const preds = [{ type: "ignored-input", target: "total" }, { type: "transform", target: "total" }, { type: "computed", target: "total" }];
  const m = matchByTypeTarget(preds, ak);
  // strict: only ignored-input/total matches → 1 of 3 distinct predicted keys
  assert.equal(m.precisionVsTruth, 0.333, "3 server-control variants on one field don't all count as correct");
  // mechanism-blind view is deduped too — one server-controlled/total key, matched → precision 1 over 1 distinct
  assert.equal(m.mechanismBlind.precisionVsTruth, 1, "coarse view dedups the 3 variants to one key");
});

test("inconclusive LOWERS coverage — it cannot hide errors", () => {
  const ak = [{ id: "a", type: "uniqueness", target: "email" }];
  const ruled = proberAgreement([{ type: "uniqueness", target: "email", verdict: "confirmed" }], ak);
  const abstained = proberAgreement([{ type: "uniqueness", target: "email", verdict: "inconclusive" }], ak);
  assert.equal(ruled.coverage, 1);
  assert.equal(abstained.coverage, 0, "an abstention is visible as zero coverage, not excluded silently");
  assert.equal(abstained.inconclusiveRate, 1);
});

test("keyOf collision: TWO answer-key entries on the same key are both reachable (list, not last-write)", () => {
  // two distinct source behaviors that canonicalize to the same key must not shadow each other
  const ak = [{ id: "x1", type: "ignored-input", target: "id" }, { id: "x2", type: "forced-default", target: "id" }];
  const m = matchByTypeTarget([{ type: "ignored-input", target: "id" }], ak);
  assert.equal(m.matched, 2, "one prediction on id credits BOTH co-keyed truths (neither shadowed)");
});

test("mechanism mismatch is a strict MISS but a labeled coarse HIT (no laundering in the headline)", () => {
  const ak = [{ id: "t", type: "transform", target: "email" }];
  const m = matchByTypeTarget([{ type: "ignored-input", target: "email" }], ak);
  assert.equal(m.recallAll, 0, "headline: predicting ignored-input when truth is transform is a miss");
  assert.equal(m.mechanismBlind.recallAll, 1, "coarse (labeled): both are server-controlled");
});

test("vocabulary synonyms fold so the answer key's spelling doesn't decide correctness", () => {
  assert.equal(canonical("transition"), "illegal-transition");
  assert.equal(canonical("guard"), "delete-guard");
  assert.equal(canonical("forced-default"), "ignored-input");
  assert.equal(strictKey({ type: "transition", target: "status" }), strictKey({ type: "illegal-transition", target: "status" }));
  assert.equal(family("computed"), "server-controlled");
  assert.equal(family("uniqueness"), "uniqueness");
  // round-trip: every synonym resolves to a canonical type
  for (const t of ["transition", "guard", "forced-default", "side-effect", "write-only"]) assert.ok(CANONICAL_TYPES.includes(canonical(t)), `${t} → ${canonical(t)} is canonical`);
});
