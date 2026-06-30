// The cross-run gap aggregator: ingest many run-records' fixTasks, normalize the prose into
// stable CATEGORIES, and rank by how many SITES each gap blocks (weighted by tier) — so we spend
// the next fix where it unlocks the most sites. This is the compute-allocation lever.

import { test } from "node:test";
import assert from "node:assert/strict";
import { categorize, aggregate, renderBacklog } from "../cloner/gaps.js";

test("categorizes fix-task prose into stable buckets", () => {
  assert.equal(categorize("Behavior off: GET /api/contacts/:id — expected status 200 not returned (clone: 404)"), "behavioral:status-mismatch");
  assert.equal(categorize("Structure off (Dice 0.82 < 0.9). Missing/short elements: .card"), "structural:low-similarity");
  assert.equal(categorize("Styling off: .btn color expected #fff"), "style-token:mismatch");
  assert.equal(categorize("Layout broken in region(s): header"), "visual:region-layout");
  assert.equal(categorize("Visual off (7% pixels differ)"), "visual:pixel-diff");
});

const runs = [
  { site: "alpha", tier: "T3", fixTasks: [{ instructions: ["Behavior off: PUT /x — expected status 200 not returned (clone: 404)"] }, { instructions: ["Styling off: .btn"] }] },
  { site: "beta", tier: "T2", fixTasks: [{ instructions: ["Behavior off: GET /y — status 200 not returned (clone: 404)"] }] },
  { site: "gamma", tier: "T4", fixTasks: [{ instructions: ["Layout broken in region(s): sidebar"] }] },
];

test("ranks gaps by distinct sites blocked, weighted by tier", () => {
  const ranked = aggregate(runs);
  // behavioral:status-mismatch blocks 2 sites (alpha T3, beta T2) → highest site count
  const top = ranked[0];
  assert.equal(top.category, "behavioral:status-mismatch");
  assert.equal(top.sites, 2);
  assert.deepEqual(top.tiers, ["T2", "T3"]);
  // every category present; within a faithfulness class, scores descend
  assert.ok(ranked.some((r) => r.category === "visual:region-layout"));
  for (let i = 1; i < ranked.length; i++) {
    if (ranked[i - 1].faithfulness === ranked[i].faithfulness) assert.ok(ranked[i - 1].score >= ranked[i].score);
  }
});

test("ranks faithfulness gaps above by-design visual divergence", () => {
  // a visual gap blocking MORE sites must still rank below a faithfulness gap (compute pays off
  // on structural/style/behavioral, not on the regenerated-content visual layer).
  const r = aggregate([
    { site: "a", tier: "T4", fixTasks: [{ instructions: ["Visual off (20% pixels differ)"] }] },
    { site: "b", tier: "T4", fixTasks: [{ instructions: ["Visual off (20% pixels differ)"] }] },
    { site: "c", tier: "T2", fixTasks: [{ instructions: ["Styling off: .btn"] }] },
  ]);
  assert.equal(r[0].category, "style-token:mismatch", "a faithfulness gap ranks first even with fewer sites");
  assert.equal(r[0].faithfulness, true);
  assert.equal(r[r.length - 1].faithfulness, false);
});

test("renders a content-free markdown backlog (categories/counts only, no site content)", () => {
  const md = renderBacklog(aggregate(runs), { runs: runs.length });
  assert.match(md, /Gap backlog/i);
  assert.match(md, /behavioral:status-mismatch/);
  assert.match(md, /2 sites/);
  assert.ok(!/api\/contacts|\.btn/.test(md), "backlog must not leak per-site selectors/paths");
});
