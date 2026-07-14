// The oracle self-test validates prober + honest metrics WITHOUT any LLM. Ground truth is EMPIRICAL:
// the oracle's own hidden logic must probe as confirmed for every PROBEABLE behavior (not every
// behavior — a black-box probe can't verify a password hash it never sees), demonstrably FALSE claims
// must be REFUTED, and nothing false may slip through as a confirmation.

import { test } from "node:test";
import assert from "node:assert/strict";
import { scorePredictions, oracleTruth } from "../cloner/logic-oracle-bench.js";

test("the oracle's own truth: every PROBEABLE behavior confirms, zero false-confirms/false-refutes", async () => {
  const { perResource, summary } = await scorePredictions(oracleTruth());
  for (const [name, r] of Object.entries(perResource)) {
    assert.equal(r.falseConfirm, 0, `${name}: no fabrication confirmed`);
    assert.equal(r.falseRefute, 0, `${name}: never refutes its own true behavior`);
    assert.equal(r.recallProbeable, 1, `${name}: every PROBEABLE behavior recovered (covered ${r.covered}/${r.probeableBehaviors})`);
  }
  assert.equal(summary.confirmPrecision, 1, "every confirmation is a real behavior (truth-grounded)");
  assert.equal(summary.falseConfirmations, 0);
  // HONEST BOUND: not every behavior is probeable — users.transform/password (a hash we never see) is
  // inconclusive, so recallAll < 1. Existence ≠ content.
  assert.ok(summary.recallAll < 1, "recallAll is below 1: some real behavior is not black-box probeable");
  assert.ok(perResource.users.inconclusive >= 1, "the password-hash transform is honestly inconclusive, not confirmed");
});

test("FALSE claims are REFUTED by the live server (not rubber-stamped)", async () => {
  const { perResource } = await scorePredictions({
    orders: [
      { type: "ignored-input", target: "notes" }, // FALSE: notes IS honored (a plain field)
      { type: "uniqueness", target: "quantity" }, // FALSE: quantity is not unique
      { type: "transform", target: "notes" }, // FALSE: notes is stored verbatim
    ],
    users: [{ type: "not-returned", target: "email" }], // FALSE: email IS returned
  });
  assert.equal(perResource.orders.falseConfirm, 0, "no false order claim slips through as confirmed");
  assert.equal(perResource.orders.trueRefute, 3, "all three false order claims refuted by the server");
  assert.equal(perResource.users.trueRefute, 1, "false 'email not returned' claim refuted");
});

test("a MIXED set scores partial recall + real fabrication (the honest middle)", async () => {
  const { perResource } = await scorePredictions({
    orders: [
      { type: "ignored-input", target: "status" }, // true
      { type: "uniqueness", target: "email" }, // true
      { type: "delete-guard", whenField: "status", whenValue: "paid" }, // true
      { type: "ignored-input", target: "notes" }, // FALSE
    ],
    users: [],
  });
  const o = perResource.orders;
  assert.equal(o.trueConfirm, 3, "3 true behaviors confirmed");
  assert.equal(o.trueRefute, 1, "1 fabrication caught");
  assert.equal(o.falseConfirm, 0, "no fabrication confirmed");
  assert.equal(o.confirmPrecision, 1, "every confirmation is real");
  assert.equal(o.covered, 3, "3 distinct oracle behaviors covered");
});
