// #3 — the extended formula miner recovers what the basic fitter missed: a hidden RATE constant with
// ROUNDING, a CHAINED sum, and a PIECEWISE/tiered rule — all as exact structured specs, verified on
// fresh data, and reproduced by the learned model (convergence).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createFormulaOracle, FORMULA_CONTRACT, FORMULA_SAMPLE } from "../cloner/lib/discover/formula-oracle.js";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { fitFormula, formulaStr, evalSpec } from "../cloner/lib/discover/formula.js";
import { discoverResource } from "../cloner/discover.js";

let server, base, R;
const RES = () => ({ path: "/carts", fields: FORMULA_CONTRACT.fields, validSample: FORMULA_SAMPLE });
before(async () => { server = createFormulaOracle(); await new Promise((r) => server.listen(0, r)); base = `http://localhost:${server.address().port}`; R = httpResponder(base); });
after(() => server.close());

test("fitFormula recovers a rate constant, rounding, and a tier", () => {
  // rate + round: y = round(0.0825 * s, 2)
  const rate = [10, 13, 27, 41, 55].map((s) => ({ y: Math.round(s * 0.0825 * 100) / 100, x: { s } }));
  const rf = fitFormula(rate); assert.equal(rf.t, "round"); assert.equal(rf.inner.k, 0.0825, "recovered the exact rate constant");
  // tier: y = q<=5 ? 12 : 0
  const tier = [1, 3, 5, 6, 8, 10].map((q) => ({ y: q <= 5 ? 12 : 0, x: { q } }));
  const tf = fitFormula(tier); assert.equal(tf.t, "piece"); assert.equal(tf.on, "q");
  assert.equal(evalSpec(tf, { q: 2 }), 12); assert.equal(evalSpec(tf, { q: 9 }), 0);
});

test("discovers the full pricing chain on the oracle — no predictions", async () => {
  const { behaviors } = await discoverResource(R, RES(), { random: 10 });
  const f = (t) => behaviors.find((b) => b.type === "computed" && b.target === t);
  assert.equal(f("subtotal").formula, "quantity*unit_price");
  assert.equal(formulaStr(f("tax").spec), "round(0.0825*subtotal,2)", "recovered rate 0.0825 + round(2), chained off subtotal");
  assert.ok(["subtotal+tax", "tax+subtotal"].includes(f("total").formula), "recovered the chained sum");
  assert.equal(f("shipping").spec.t, "piece", "recovered the tiered shipping rule");
  assert.equal(f("shipping").spec.on, "quantity");
});

test("chained formulas converge: the learned model reproduces the target", async () => {
  const { residualDivergences } = await discoverResource(R, RES(), { random: 10 });
  assert.ok(residualDivergences <= 1, `converged (residual=${residualDivergences}) — chained computeds reproduced`);
});
