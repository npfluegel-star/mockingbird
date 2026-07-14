// SELF-TEST (oracle is self-authored — L1): these numbers show the prober can adjudicate the oracle's
// own catalog, NOT that aggression is free in general. The honest finding: a max-aggressive enumerator
// recovers more PROBEABLE behavior than a conservative heuristic, and on this oracle verification prunes
// its fabrications — but "aggression is free" is an ORACLE artifact; external targets (D5) show residual
// false-confirmations, so the general claim is DENTED, not proven. Never quote these as capability.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ORACLE } from "../cloner/lib/oracle-api.js";
import { scorePredictions } from "../cloner/logic-oracle-bench.js";
import { heuristicPredictAll } from "../cloner/lib/heuristic-predictor.js";
import { enumerateAll } from "../cloner/lib/enumerate-predictor.js";

const contracts = Object.fromEntries(Object.entries(ORACLE).map(([n, r]) => [n, r.contract]));

test("[self-test] enumeration recovers MORE probeable behavior than the conservative heuristic", async () => {
  const heur = await scorePredictions(heuristicPredictAll(contracts));
  const enumerated = Object.fromEntries(Object.entries(ORACLE).map(([n, r]) => [n, enumerateAll(r.contract)]));
  const enum_ = await scorePredictions(enumerated);
  // recall is measured on the EMPIRICALLY-probeable subset, full denominator (recallAll) reported too
  assert.ok(enum_.summary.recallProbeable >= heur.summary.recallProbeable, `enumerate recallProbeable ${enum_.summary.recallProbeable} ≥ heuristic ${heur.summary.recallProbeable}`);
  assert.equal(enum_.summary.recallProbeable, 1, "enumerate reaches every probeable behavior (incl. domain caps the heuristic misses)");
  assert.ok(enum_.summary.recallAll < 1, "recallAll stays below 1 — some real behavior is not black-box probeable (existence ≠ content)");
});

test("[self-test] aggression is only safe BECAUSE of verification — the enumerator casts wide and probing prunes", async () => {
  const enumerated = Object.fromEntries(Object.entries(ORACLE).map(([n, r]) => [n, enumerateAll(r.contract)]));
  const s = await scorePredictions(enumerated);
  assert.ok(s.summary.refuted > 5, `many fabrications cast (${s.summary.refuted}) — worthless without verification`);
  // on the oracle the prober prunes ALL fabrications; this is self-consistency, NOT a general guarantee.
  // The honest guard is confirm-precision (truth-grounded), not a tautological "confirmed-only precision".
  assert.equal(s.summary.confirmPrecision, 1, "on THIS oracle every confirmation is real (self-test — external targets differ)");
  assert.equal(s.summary.falseConfirmations, 0, "no fabrication survives verification on the oracle");
});
