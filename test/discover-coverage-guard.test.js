// CORPUS COVERAGE GUARD — the real CONSUMER of coverageVerdict/highRiskGaps. Runs the probe-coverage
// instrument across the whole accumulated stress corpus and asserts NO oracle carries a HIGH-severity
// (actionable) coverage gap. This gates the probe battery: a future generator change that reintroduces a
// field correlation (the inverse-boolean class), a server-set false positive, or an under-exercised enum
// will fail here — turning coverage from a passive annotation into an enforced invariant.
import { test } from "node:test";
import assert from "node:assert/strict";
import { auditCorpus, stressCorpus } from "../cloner/coverage-audit.js";

test("corpus coverage guard — no oracle carries a HIGH-severity (actionable) coverage gap", async () => {
  const corpus = stressCorpus();
  assert.ok(corpus.length >= 30, `paired a substantial corpus (${corpus.length} oracles)`);
  const { highFindings, byVerdict } = await auditCorpus(corpus);
  assert.deepEqual(highFindings, [], `HIGH-severity coverage gaps found (a normally-firing probe stopped firing — investigate the generator):\n${highFindings.map((f) => `  ${f.specKey}: ${f.gaps.join(", ")}`).join("\n")}`);
  // sanity: the instrument ran and produced verdicts (not silently empty)
  const total = Object.values(byVerdict).reduce((a, b) => a + b, 0);
  assert.equal(total, corpus.length, "every oracle produced a coverageVerdict");
});
