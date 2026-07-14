// Phase 4 — the hybrid: an LLM/heuristic PROPOSES candidate behaviors, but they are not trusted. They
// enter the SAME falsification gauntlet as mined candidates; a wrong proposal is killed on fresh data.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createOracle, ORACLE } from "../cloner/lib/oracle-api.js";
import { httpResponder } from "../cloner/lib/discover/differential.js";
import { discoverResource } from "../cloner/discover.js";

let server, base, R;
const RES = () => ({ path: "/orders", fields: ORACLE.orders.contract.fields, validSample: ORACLE.orders.validSample });
before(async () => { server = createOracle(); await new Promise((r) => server.listen(0, r)); base = `http://localhost:${server.address().port}`; R = httpResponder(base); });
after(() => server.close());

test("wrong proposals are FALSIFIED, not trusted; correct discovery is unaffected", async () => {
  const proposals = [
    { type: "computed", target: "total", formula: "quantity+unit_price" }, // WRONG (real = product)
    { type: "uniqueness", target: "notes" },                                // WRONG (notes not unique)
    { type: "rejected-value", target: "notes", direction: "max" },          // WRONG (no notes cap)
  ];
  const { behaviors } = await discoverResource(R, RES(), { random: 6, proposals });
  // no proposed falsehood survived
  assert.ok(!behaviors.some((b) => b.source === "proposed"), "every wrong proposal was falsified on fresh data");
  assert.ok(!behaviors.some((b) => b.type === "uniqueness" && b.target === "notes"), "spurious uniqueness rejected");
  // the mined truth is intact (the real product formula, not the proposed sum)
  assert.equal(behaviors.find((b) => b.type === "computed" && b.target === "total").formula, "round(quantity*unit_price,2)");
  assert.ok(behaviors.some((b) => b.type === "rejected-value" && b.target === "unit_price" && b.value === 10000));
});
