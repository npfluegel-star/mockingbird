// D4 rigor harness: content-hash freeze, k-trial confidence intervals, ≥2-reader adjudication.
import { test } from "node:test";
import assert from "node:assert/strict";
import { digest, canonicalJSON, manifest } from "../cloner/lib/freeze.js";
import { stats, repeatedTrials } from "../cloner/lib/trials.js";
import { adjudicate } from "../cloner/lib/adjudicate.js";

test("freeze: digest is stable + key-order-independent, and detects any change", () => {
  const a = { type: "uniqueness", target: "email", n: 2 };
  const b = { n: 2, target: "email", type: "uniqueness" }; // same content, different key order
  assert.equal(digest(a), digest(b), "canonical JSON ignores key order");
  assert.notEqual(digest(a), digest({ ...a, target: "sku" }), "any field change flips the digest");
  assert.equal(canonicalJSON([2, 1]), "[2,1]", "array order is preserved (it's meaningful)");
  const m = manifest({ specVersion: "v1", contract: { x: 1 }, predictions: [{ type: "uniqueness" }], answerKey: [] });
  assert.equal(m.specVersion, "v1");
  assert.ok(m.digests.contract && m.digests.predictions);
});

test("trials: mean ± 95% CI over k runs, n reported", () => {
  assert.deepEqual(stats([]).n, 0);
  const s = stats([0.8, 0.9, 0.85, 0.82, 0.88]);
  assert.equal(s.n, 5);
  assert.equal(s.mean, 0.85);
  assert.ok(s.ci95 > 0 && s.lo < s.mean && s.hi > s.mean, "a real interval around the mean");
  const single = stats([0.85]);
  assert.equal(single.ci95, null, "n=1 has no interval — an anecdote, and it says so");
});

test("trials: repeatedTrials collects per-metric stats across runs", async () => {
  let i = 0;
  const rt = await repeatedTrials(() => ({ recall: 0.5 + 0.1 * (i++ % 2), coverage: 1 }), 4, ["recall", "coverage"]);
  assert.equal(rt.k, 4);
  assert.equal(rt.byMetric.recall.n, 4);
  assert.equal(rt.byMetric.coverage.mean, 1);
  assert.ok(rt.byMetric.recall.ci95 >= 0);
});

test("adjudicate: agreement + agreed-vs-disputed, synonyms folded, nothing disputed trusted", () => {
  const readerA = [{ type: "uniqueness", target: "email" }, { type: "transition", target: "status" }, { type: "transform", target: "slug" }];
  const readerB = [{ type: "uniqueness", target: "email" }, { type: "illegal-transition", target: "status" }]; // 'transition' ≡ 'illegal-transition'
  const adj = adjudicate([readerA, readerB]);
  assert.equal(adj.readers, 2);
  assert.equal(adj.agreedCount, 2, "email + status agreed (status via synonym fold)");
  assert.equal(adj.disputedCount, 1, "slug is only in reader A → disputed, not ground truth");
  assert.ok(adj.disputed.some((d) => d.target === "slug" && d.presentIn === 1));
  assert.equal(adj.agreement, 0.667, "2 agreed of 3 union");
  assert.ok(!adj.adjudicated.some((e) => e.target === "slug"), "disputed slug is NOT in the adjudicated ground truth");
});
