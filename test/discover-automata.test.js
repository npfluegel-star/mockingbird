// #2 — the automata conformance upgrade. Because states are OBSERVABLE, we verify the visible-state
// machine exhaustively: a random-walk conformance test bounds completeness, and a determinism check with
// VARIED DATA detects a HIDDEN GUARD (legality that depends on more than the visible state).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createOracle, ORACLE } from "../cloner/lib/oracle-api.js";
import { createGuardedOracle, GUARDED_CONTRACT, GUARDED_SAMPLE } from "../cloner/lib/discover/guarded-oracle.js";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { learnTransitions, conformanceCheck } from "../cloner/lib/discover/automata.js";

test("clean lifecycle: conformance is deterministic + complete with zero counterexamples", async () => {
  const s = createOracle(); await new Promise((r) => s.listen(0, r)); const R = httpResponder(`http://localhost:${s.address().port}`);
  const res = { path: "/orders", fields: ORACLE.orders.contract.fields, validSample: ORACLE.orders.validSample };
  const machine = await learnTransitions(R, res, "status");
  const c = await conformanceCheck(R, res, "status", machine);
  s.close();
  assert.equal(c.deterministic, true, "no hidden guard on the plain lifecycle");
  assert.equal(c.counterexamples, 0, "the learned graph predicts every random-walk step");
  assert.match(c.completeness, /COMPLETE over 3 observable states/);
});

test("HIDDEN GUARD: paid→shipped depends on quantity (not the visible state) — detected + attributed", async () => {
  const s = createGuardedOracle(); await new Promise((r) => s.listen(0, r)); const R = httpResponder(`http://localhost:${s.address().port}`);
  const res = { path: "/tickets", fields: GUARDED_CONTRACT.fields, validSample: GUARDED_SAMPLE };
  const machine = await learnTransitions(R, res, "status");
  const c = await conformanceCheck(R, res, "status", machine);
  s.close();
  assert.equal(c.deterministic, false, "the visible-state machine is NOT the whole story");
  const g = c.nondeterministic.find((n) => n.from === "paid" && n.to === "shipped");
  assert.ok(g, "the guarded edge is flagged");
  assert.equal(g.dataGuard, "quantity", "attributed the hidden guard to the quantity field");
  assert.match(c.completeness, /HIDDEN GUARD/);
});
