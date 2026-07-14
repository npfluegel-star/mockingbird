// Phase 1 — the differential spine must surface EVERY hidden behavior of the oracle as a divergence
// against a naive echo model, WITHOUT being told what to look for (discovery, not adjudication).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createOracle, ORACLE } from "../cloner/lib/oracle-api.js";
import { httpResponder, echoModel, differential } from "../cloner/lib/discover/differential.js";
import { generateScenarios } from "../cloner/lib/discover/generate.js";

let server, base;
before(async () => { server = createOracle(); await new Promise((r) => server.listen(0, r)); base = `http://localhost:${server.address().port}`; });
after(() => server.close());

test("divergences reveal the oracle's hidden behaviors with no prediction", async () => {
  const res = { path: "/orders", fields: ORACLE.orders.contract.fields, validSample: ORACLE.orders.validSample };
  const { divergences, traces } = await differential(httpResponder(base), echoModel(), generateScenarios(res, { random: 4 }));
  assert.ok(traces.length > 10, "collected a trace set for mining");
  const has = (pred) => divergences.some(pred);
  // forced default (status): client sent 'shipped', server forced 'draft'
  assert.ok(has((d) => d.kind === "field-value" && d.field === "status" && String(d.target) === "draft"), "forced status surfaced");
  // server-set id: client sent 987654, server assigned its own
  assert.ok(has((d) => d.kind === "field-value" && d.field === "id" && String(d.target) !== "987654"), "ignored/server-set id surfaced");
  // computed total: sent value != stored value
  assert.ok(has((d) => d.kind === "field-value" && d.field === "total"), "computed total surfaced (formula fittable from traces)");
  // transform: mixed-case email normalized
  assert.ok(has((d) => d.kind === "field-value" && d.field === "email" && String(d.target) === String(d.target).toLowerCase()), "email normalization surfaced");
  // uniqueness: duplicate → status divergence (409 vs 201)
  assert.ok(has((d) => d.kind === "status" && d.family === "duplicate" && d.targetStatus === 409), "uniqueness surfaced");
  // cap: boundary → status divergence (422 vs 201)
  assert.ok(has((d) => d.kind === "status" && d.family === "boundary" && d.targetStatus === 422), "a hidden cap surfaced");
  // illegal transition: PUT to an illegal state → status divergence
  assert.ok(has((d) => d.kind === "status" && d.op.method === "PUT" && d.targetStatus === 422), "illegal transition surfaced");
});

test("status divergences don't emit spurious field noise (incomparable bodies)", async () => {
  const res = { path: "/orders", fields: ORACLE.orders.contract.fields, validSample: ORACLE.orders.validSample };
  const { divergences } = await differential(httpResponder(base), echoModel(), generateScenarios(res, { random: 0 }));
  // on a duplicate's rejected 2nd POST, we must NOT emit field-value/added/dropped for that step
  const dupStatus = divergences.filter((d) => d.family === "duplicate" && d.kind === "status");
  const dupFieldNoise = divergences.filter((d) => d.family === "duplicate" && d.kind !== "status" && d.op?.method === "POST" && d.targetStatus === undefined && d.kind === "field-dropped");
  assert.ok(dupStatus.length >= 1);
  assert.equal(dupFieldNoise.length, 0, "no field noise on the incomparable rejected create");
});
