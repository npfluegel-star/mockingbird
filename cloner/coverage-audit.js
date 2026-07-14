// COVERAGE AUDIT — run the probe-coverage instrument (lib/discover/coverage.js) across a corpus of oracles
// and report the coverageVerdict distribution + HIGH-severity (actionable) coverage failures + the systemic
// blind-spot distribution. A HIGH finding = a probe that NORMALLY fires didn't for that oracle (a correlated
// field pair, an under-exercised enum) — a real, actionable coverage gap. Systemic = a constant tool blind
// spot (empty/whitespace/wrong-type, secret/email policy exclusions).
//
// Two consumers: the CLI (`node cloner/coverage-audit.js`) for ad-hoc runs, and test/discover-coverage-guard
// as a REGRESSION GATE — no corpus oracle may carry an unexplained high-severity coverage gap, so a future
// probe/generator change that reintroduces a field correlation or a server-set false positive fails the suite.
import * as SO from "./lib/discover/stress-oracles.js";
import { httpResponder } from "./lib/discover/differential.js";
import { discoverResource } from "./discover.js";

const pascal = (k) => k[0] + k.slice(1).toLowerCase(); // ARTICLES→Articles, PROFILES2→Profiles2

// The accumulated stress corpus: every ALL-CAPS spec export with a matching create<Name>Oracle() factory.
export function stressCorpus() {
  return Object.keys(SO)
    .filter((k) => k === k.toUpperCase() && SO[k]?.path && Array.isArray(SO[k].fields) && typeof SO[`create${pascal(k)}Oracle`] === "function")
    .map((k) => ({ specKey: k, factory: SO[`create${pascal(k)}Oracle`], res: SO[k] }));
}

export async function auditOracle({ specKey, factory, res }, opts = {}) {
  const s = factory(); await new Promise((r) => s.listen(0, r));
  try {
    const o = await discoverResource(httpResponder(`http://localhost:${s.address().port}`), { ...res, validSample: res.sample ?? res.validSample }, { random: opts.random ?? 8 });
    return { specKey, verdict: o.coverageVerdict, ruleResidual: o.ruleResidual, contentGaps: o.contentGaps.length, highRiskGaps: o.highRiskGaps, systemic: o.coverageGaps.filter((g) => g.severity === "systemic") };
  } finally { s.close(); }
}

export async function auditCorpus(corpus = stressCorpus(), opts = {}) {
  const results = [];
  for (const c of corpus) results.push(await auditOracle(c, opts)); // sequential: fresh port per oracle, keeps output deterministic
  const byVerdict = {}, systemicDist = {}, highFindings = [];
  for (const r of results) {
    byVerdict[r.verdict] = (byVerdict[r.verdict] || 0) + 1;
    for (const g of r.systemic) systemicDist[g.region] = (systemicDist[g.region] || 0) + 1;
    if (r.highRiskGaps.length) highFindings.push({ specKey: r.specKey, gaps: r.highRiskGaps.map((g) => `${g.field}:${g.region}`) });
  }
  return { results, byVerdict, systemicDist, highFindings };
}

if (process.argv[1] && process.argv[1].endsWith("coverage-audit.js")) {
  const { results, byVerdict, systemicDist, highFindings } = await auditCorpus();
  console.log(`\n=== COVERAGE AUDIT: ${results.length} oracles ===`);
  console.log("Verdict:", JSON.stringify(byVerdict));
  console.log("\nHIGH-severity coverage failures (actionable — a normally-firing probe didn't):");
  if (!highFindings.length) console.log("  (none — every oracle's normally-covered regions were exercised)");
  for (const f of highFindings) console.log(`  ${f.specKey}: ${f.gaps.join(", ")}`);
  console.log("\nSystemic blind-spot distribution (constant tool limits):", JSON.stringify(systemicDist));
}
