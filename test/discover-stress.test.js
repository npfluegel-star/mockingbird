// STRESS regression — oracles the engine was NOT tuned on, each guarding a redline finding: the
// convergence metric is now HONEST (contentGaps surfaced, not hidden), the grammar reaches string caps /
// multi-tier piecewise / string derivations, and the divergence-driven design still INVENTS NOTHING on a
// convention-violator. Every oracle must fully converge: ruleResidual 0 AND contentGaps 0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { discoverResource } from "../cloner/discover.js";
import * as SO from "../cloner/lib/discover/stress-oracles.js";

async function discover(make, res) {
  const s = make(); await new Promise((r) => s.listen(0, r));
  try { return await discoverResource(httpResponder(`http://localhost:${s.address().port}`), { ...res, validSample: res.sample }, { random: 10 }); }
  finally { s.close(); }
}
const has = (bs, type, target) => bs.find((b) => b.type === type && b.target === target);

test("convention-violator (sessions): the engine INVENTS NOTHING — no false not-returned/uniqueness", async () => {
  const o = await discover(SO.createSessionsOracle, SO.SESSIONS);
  assert.ok(!o.behaviors.some((b) => b.type === "not-returned"), "password is RETURNED → no false not-returned");
  assert.ok(!o.behaviors.some((b) => b.type === "uniqueness"), "no unique keys → no false uniqueness");
  assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
});

test("articles: string maxLength cap + reverse-slug + wordcount — all recovered, honest convergence", async () => {
  const o = await discover(SO.createArticlesOracle, SO.ARTICLES);
  assert.equal(has(o.behaviors, "rejected-value", "title")?.value, 20, "recovered the EXACT string cap (maxLength=20)");
  assert.equal(has(o.behaviors, "str-derived", "slug")?.formula, "reverse(title)", "recovered the reverse-slug transform");
  assert.equal(has(o.behaviors, "computed", "wordcount")?.formula, "wordcount(body)", "recovered the string→numeric metric");
  assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
});

test("people: string-concat fullName + hidden rate 0.9 — recovered", async () => {
  const o = await discover(SO.createPeopleOracle, SO.PEOPLE);
  assert.equal(has(o.behaviors, "str-derived", "fullName")?.spec.t, "concat", "recovered the multi-field string concat");
  assert.match(has(o.behaviors, "computed", "pay")?.formula || "", /0\.9/, "recovered the hidden 0.9 rate");
  assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
});

test("products: 3-TIER piecewise discount + chained total — recovered", async () => {
  const o = await discover(SO.createProductsOracle, SO.PRODUCTS);
  assert.equal(has(o.behaviors, "computed", "discount")?.spec.t, "piece", "recovered a piecewise (multi-tier) discount");
  assert.ok(has(o.behaviors, "computed", "total"), "recovered the chained total");
  assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
});

test("tasks: CYCLIC lifecycle (done→open reopen) recovered", async () => {
  const o = await discover(SO.createTasksOracle, SO.TASKS);
  const m = has(o.behaviors, "transitions", "status");
  assert.deepEqual(m?.allowed?.done, ["open"], "recovered the reopen back-edge");
  assert.equal(o.ruleResidual, 0); assert.deepEqual(o.contentGaps, []);
});
