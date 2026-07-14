// M0: the backend gap aggregator categorizes Tier-3 residue / divergences into stable
// backend-behavior classes and ranks them by targets-blocked.

import { test } from "node:test";
import assert from "node:assert/strict";
import { categorize, aggregate } from "../cloner/backend-gaps.js";

test("categorize maps residue strings to stable behavior classes", () => {
  assert.equal(categorize("server-derived field `createdAt` — value not confirmable"), "computed:unexplained");
  assert.equal(categorize("observed 403 auth but policy not reproduced"), "authz:unmapped");
  assert.equal(categorize("illegal status transition rejected"), "workflow:transitions");
  assert.equal(categorize("favoritesCount = count of related"), "aggregate:rollup");
  assert.equal(categorize("response shape keys differ"), "shape:mismatch");
});

test("aggregate ranks by targets-blocked and reports rule coverage + mean score", () => {
  const runs = [
    { site: "a", grade: { score: 1 }, tier3: ["server-derived field createdAt"], discovered: { required: ["name"], enums: { s: ["x"] }, foreignKeys: [], unique: ["email"], computed: [] } },
    { site: "b", grade: { score: 0.8 }, tier3: ["server-derived field updatedAt", "observed 401 auth not reproduced"], discovered: { required: ["name"], enums: {}, foreignKeys: ["companyId"], unique: [], computed: [] } },
  ];
  const agg = aggregate(runs);
  assert.equal(agg.meanScore, 0.9);
  assert.equal(agg.ranked[0].category, "computed:unexplained"); // blocks both targets
  assert.equal(agg.ranked[0].sites, 2);
  assert.equal(agg.ruleCoverage.required, 2);
  assert.equal(agg.ruleCoverage.foreignKeys, 1);
});
