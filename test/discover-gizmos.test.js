// The hostile oracle (envelope-wrapped, full-replace PUT, coupled fields, MULTIPLE unique keys, disabled
// DELETE) must FULLY converge: every planted behavior discovered, both unique keys found, PUT-full-replace
// detected, and residual 0. Guards the two closed gaps against regression.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createAdversarialOracle, ADV_CONTRACT, ADV_SAMPLE, ADV_TRUTH } from "../cloner/lib/adversarial-oracle.js";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { discoverResource } from "../cloner/discover.js";

let server, R;
before(async () => { server = createAdversarialOracle(); await new Promise((r) => server.listen(0, r)); R = httpResponder(`http://localhost:${server.address().port}`); });
after(() => server.close());

const fam = (t) => (["ignored-input", "forced-default", "computed", "server-set", "transform", "str-derived", "default"].includes(t) ? "server-controlled" : t === "transitions" ? "illegal-transition" : t);

test("hostile oracle fully converges: all planted found, BOTH unique keys, full-replace detected, residual 0", async () => {
  const { behaviors, residualDivergences } = await discoverResource(R, { path: "/gizmos", fields: ADV_CONTRACT.fields, validSample: ADV_SAMPLE }, { random: 8 });
  // gap 1: BOTH unique fields (not just the natural key)
  const uniq = behaviors.filter((b) => b.type === "uniqueness").map((b) => b.target).sort();
  assert.deepEqual(uniq, ["email", "sku"], "recovered every unique key, not just email");
  // gap 2: full-replace PUT detected
  assert.ok(behaviors.some((b) => b.type === "put-full-replace"), "PUT-full-replace detected");
  // nothing planted is missed (server-control family folds)
  const found = new Set(behaviors.map((b) => `${fam(b.type)}/${b.target}`));
  const planted = [...new Set(Object.entries(ADV_TRUTH).filter(([, v]) => v).map(([k]) => { const [t, tg] = k.split("/"); return `${fam(t)}/${tg}`; }))];
  assert.deepEqual(planted.filter((k) => !found.has(k)), [], "no planted behavior missed");
  // and the learned model reproduces the whole hostile target
  assert.equal(residualDivergences, 0, "residual 0 — the learned model reproduces the hostile oracle exactly");
});
