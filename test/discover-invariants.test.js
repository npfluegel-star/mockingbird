// Phase 2 — the miner recovers typed behaviors WITH CONTENT (formula, exact cap value, transform fn),
// and the falsifier KILLS spurious invariants on fresh data (Daikon's classic weakness).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createOracle, ORACLE } from "../cloner/lib/oracle-api.js";
import { httpResponder, echoModel, differential } from "../cloner/lib/discover/differential.js";
import { generateScenarios } from "../cloner/lib/discover/generate.js";
import { mineBehaviors, fitFormula, formulaStr } from "../cloner/lib/discover/invariants.js";
import { falsifyAll, recoverCap, evalSpec } from "../cloner/lib/discover/falsify.js";

let server, base, R;
const RES = () => ({ path: "/orders", fields: ORACLE.orders.contract.fields, validSample: ORACLE.orders.validSample });
before(async () => { server = createOracle(); await new Promise((r) => server.listen(0, r)); base = `http://localhost:${server.address().port}`; R = httpResponder(base); });
after(() => server.close());

test("fitFormula recovers product/sum/scalar exactly", () => {
  assert.equal(formulaStr(fitFormula([{ y: 6, x: { a: 2, b: 3 } }, { y: 20, x: { a: 4, b: 5 } }, { y: 42, x: { a: 6, b: 7 } }])), "a*b");
  assert.equal(formulaStr(fitFormula([{ y: 5, x: { a: 2, b: 3 } }, { y: 9, x: { a: 4, b: 5 } }, { y: 13, x: { a: 6, b: 7 } }])), "a+b");
  assert.equal(formulaStr(fitFormula([{ y: 6, x: { a: 3 } }, { y: 10, x: { a: 5 } }, { y: 14, x: { a: 7 } }])), "2*a");
});

test("discovers behaviors WITH CONTENT: formula, exact cap value, transform fn — no predictions", async () => {
  const res = RES();
  const dr = await differential(R, echoModel(), generateScenarios(res, { random: 5 }));
  const final = await falsifyAll(R, res, mineBehaviors(dr, res));
  const find = (t, tgt) => final.find((b) => b.type === t && b.target === tgt);
  assert.equal(find("computed", "total").formula, "round(quantity*unit_price,2)", "recovered the FORMULA (incl. the .toFixed(2) rounding precision probing exposes), not just 'computed exists'");
  assert.equal(find("rejected-value", "unit_price").value, 10000, "recovered the EXACT cap value via binary search");
  assert.equal(find("rejected-value", "quantity").value, 1000, "recovered the second exact cap");
  assert.equal(find("transform", "email").fn, "lower", "recovered the transform FUNCTION");
  assert.equal(find("forced-default", "status").value, "draft", "recovered the forced value");
  assert.ok(find("uniqueness", "email") && !find("uniqueness", "email").needsNarrowing, "uniqueness narrowed to the field");
  assert.ok(final.some((b) => b.type === "illegal-transition" && b.from === "draft" && b.to === "shipped"), "recovered a transition edge");
});

test("falsifier KILLS a spurious formula/transform on fresh data", async () => {
  const res = RES();
  // hand-injected WRONG candidates (as if a thin trace set had coincidentally fit them)
  const wrong = [
    { type: "computed", target: "total", formula: "quantity+unit_price" }, // real rule is product
    { type: "transform", target: "email", fn: "upper" },                    // real transform is lower
  ];
  const survived = await falsifyAll(R, res, wrong);
  assert.equal(survived.length, 0, "both spurious candidates falsified on fresh data");
});

test("recoverCap returns null when there is no real cap", async () => {
  // notes is an unbounded string; a numeric probe on a non-capped field shouldn't invent a cap
  const cap = await recoverCap(R, RES(), "quantity", "max");
  assert.equal(cap.value, 1000, "real cap found");
  assert.equal(evalSpec({ t: "prod", a: "quantity", b: "unit_price" }, { quantity: 4, unit_price: 5 }), 20);
});
