// #1 — widen coverage. Combinatorial (enum-value × optional-omission) scenarios discover a CROSS-FIELD
// conditional rule a single-field prober can't reach, and the engine reports a RESPONSE-SPACE coverage
// metric (how many distinct response classes it exercised) as an honest surface measure.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createConditionalOracle, CONDITIONAL_CONTRACT, CONDITIONAL_SAMPLE } from "../cloner/lib/discover/conditional-oracle.js";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { discoverResource } from "../cloner/discover.js";

let server, base, R;
const RES = () => ({ path: "/issues", fields: CONDITIONAL_CONTRACT.fields, validSample: CONDITIONAL_SAMPLE });
before(async () => { server = createConditionalOracle(); await new Promise((r) => server.listen(0, r)); base = `http://localhost:${server.address().port}`; R = httpResponder(base); });
after(() => server.close());

test("discovers a CROSS-FIELD conditional rule (reason required when status=archived)", async () => {
  const { behaviors } = await discoverResource(R, RES(), { random: 3 });
  const c = behaviors.find((b) => b.type === "conditional-required" && b.target === "reason");
  assert.ok(c, "conditional-required/reason discovered");
  assert.equal(c.whenField, "status");
  assert.equal(c.whenValue, "archived");
  // and it must NOT be reported as unconditionally required (reason is fine when status=open)
  assert.ok(!behaviors.some((b) => b.type === "forced-default" && b.target === "reason"));
});

test("reports a response-space coverage metric (distinct response classes exercised)", async () => {
  const { coverage } = await discoverResource(R, RES(), { random: 3 });
  assert.ok(coverage.responseBuckets >= 2, `exercised multiple response classes (${coverage.responseBuckets})`);
  assert.ok(coverage.buckets.some((b) => b.startsWith("201:")), "saw successful creates");
  assert.ok(coverage.buckets.some((b) => b.startsWith("422:")), "saw the conditional rejection class");
});

test("the conditional rule converges (learned model reproduces it)", async () => {
  const { residualDivergences } = await discoverResource(R, RES(), { random: 3 });
  assert.ok(residualDivergences <= 1, `converged (residual=${residualDivergences})`);
});
