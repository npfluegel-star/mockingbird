// Phase 6 — the honest metric for the redesigned gate. The engine is NOT told the oracle's hidden
// behaviors; we measure DISCOVERY RECALL (found / planted), CONTENT ACCURACY (exact formula, cap
// values, complete transition graph), and CONVERGENCE (residual divergences → ~0). Target-as-oracle,
// so no answer key anywhere in the metric.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createOracle, ORACLE } from "../cloner/lib/oracle-api.js";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { learnTransitions } from "../cloner/lib/discover/automata.js";
import { discoverResource } from "../cloner/discover.js";

let server, base, R;
const RES = () => ({ path: "/orders", fields: ORACLE.orders.contract.fields, validSample: ORACLE.orders.validSample });
before(async () => { server = createOracle(); await new Promise((r) => server.listen(0, r)); base = `http://localhost:${server.address().port}`; R = httpResponder(base); });
after(() => server.close());

// map a discovered behavior to the planted-truth key it satisfies (server-control family folds together)
function discoveredKeys(behaviors) {
  const fam = (t) => (["ignored-input", "forced-default", "computed", "server-set", "transform"].includes(t) ? "server-controlled" : t === "transitions" ? "illegal-transition" : t);
  return new Set(behaviors.map((b) => `${fam(b.type)}/${b.target}`));
}

test("discovery recall: every planted behavior is found, no predictions given", async () => {
  const { behaviors, traceCount } = await discoverResource(R, RES(), { random: 6 });
  assert.ok(traceCount > 10);
  const found = discoveredKeys(behaviors);
  const fam = (t) => (["ignored-input", "forced-default", "computed", "server-set", "transform"].includes(t) ? "server-controlled" : t);
  const planted = ORACLE.orders.hidden.map((h) => `${fam(h.type)}/${h.target || h.whenField}`);
  const missed = planted.filter((k) => !found.has(k));
  assert.deepEqual(missed, [], `all ${planted.length} planted behaviors discovered (missed: ${missed})`);
});

test("content accuracy: exact formula + cap values, not just existence", async () => {
  const { behaviors } = await discoverResource(R, RES(), { random: 6 });
  const f = (t, tgt) => behaviors.find((b) => b.type === t && b.target === tgt);
  assert.equal(f("computed", "total").formula, "round(quantity*unit_price,2)"); // precision probing reveals the oracle's .toFixed(2) rounding
  assert.equal(f("rejected-value", "unit_price").value, 10000);
  assert.equal(f("rejected-value", "quantity").value, 1000);
  assert.equal(f("transform", "email").fn, "lower");
  assert.equal(f("forced-default", "status").value, "draft");
  assert.ok(f("delete-guard", "status"), "delete-guard discovered via drive-then-delete");
});

test("automata: the COMPLETE forward-only transition graph is recovered", async () => {
  const m = await learnTransitions(R, RES(), "status");
  assert.equal(m.initial, "draft");
  assert.deepEqual(m.allowed.draft, ["paid"], "draft → paid only (not straight to shipped)");
  assert.deepEqual(m.allowed.paid, ["shipped"], "paid → shipped");
  assert.deepEqual(m.terminal, ["shipped"], "shipped is terminal");
});

test("convergence: the learned model re-diffs to ~zero residual divergences", async () => {
  const { residualDivergences } = await discoverResource(R, RES(), { random: 6 });
  assert.ok(residualDivergences <= 1, `converged (residual=${residualDivergences}) — model reproduces the target`);
});
