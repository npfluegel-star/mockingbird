// D2 TDD — the prober must produce CORRECT (or honestly inconclusive) verdicts against a hostile
// oracle whose real behavior is known. A FALSE-confirmation / FALSE-refutation is a failure. The
// current prober fails many of these; the fixed prober must pass. No verdict may CONFIRM a behavior
// that isn't real, nor REFUTE one that is.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { runProbe } from "../cloner/lib/prober.js";
import { createAdversarialOracle, ADV_CONTRACT, ADV_SAMPLE, ADV_TRUTH } from "../cloner/lib/adversarial-oracle.js";

let server, base;
const RES = { path: "/gizmos", contract: { name: "gizmos", fields: ADV_CONTRACT.fields }, validSample: ADV_SAMPLE };
before(async () => { server = createAdversarialOracle(); await new Promise((r) => server.listen(0, r)); base = `http://localhost:${server.address().port}`; });
after(() => server.close());

// verdict must be consistent with ground truth: real behavior → "confirmed"; not-real → NOT "confirmed"
async function check(pred) {
  const key = `${pred.type}/${pred.target || pred.whenField}`;
  const real = ADV_TRUTH[key];
  const v = await runProbe(pred, base, RES);
  if (real === true) assert.equal(v.verdict, "confirmed", `${key}: real behavior must confirm — got ${v.verdict} (${v.evidence})`);
  else assert.notEqual(v.verdict, "confirmed", `${key}: NOT real — must not false-confirm — got confirmed (${v.evidence})`);
  return v;
}

test("envelope-wrapped responses don't cause false verdicts (id/email read through {data:…})", async () => {
  await check({ type: "ignored-input", target: "id" });      // server-set → confirm (through envelope)
  await check({ type: "transform", target: "email" });        // normalized → confirm (through envelope)
});

test("honored-but-not-echoed field is NOT mistaken for ignored-input", async () => {
  await check({ type: "ignored-input", target: "secret" });   // secret IS honored → must NOT confirm ignored-input
  await check({ type: "not-returned", target: "secret" });    // but it IS write-only → confirm not-returned
});

test("not-returned requires the field to be SET first (optional field trap)", async () => {
  await check({ type: "not-returned", target: "note" });      // note IS returned → must NOT false-confirm
});

test("uniqueness is attributed to the RIGHT field (name isn't unique, sku is)", async () => {
  await check({ type: "uniqueness", target: "name" });        // name not unique → must NOT false-confirm (sku collision)
  await check({ type: "uniqueness", target: "sku" });         // sku unique → confirm
  await check({ type: "uniqueness", target: "email" });       // email unique → confirm
});

test("rejected-value distinguishes a real cap from format rejection", async () => {
  await check({ type: "rejected-value", target: "email" });   // no length cap → must NOT false-confirm (format ≠ cap)
  await check({ type: "rejected-value", target: "qty" });     // real 1..100 cap → confirm
});

test("delete-guard needs a control (always-disabled DELETE is not a state guard)", async () => {
  await check({ type: "delete-guard", whenField: "status", whenValue: "archived" }); // delete always 403 → must NOT confirm a guard
});

test("illegal-transition works through full-replace PUT + a legal control", async () => {
  await check({ type: "ignored-input", target: "status" });   // create forces 'new' → confirm
  await check({ type: "illegal-transition", target: "status", from: "active", to: "new" }); // active→new illegal → confirm
});
