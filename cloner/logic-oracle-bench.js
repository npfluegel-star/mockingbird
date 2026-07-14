#!/usr/bin/env node
// RIGOROUS logic-inference benchmark — the running-oracle version. Inference sees only the observable
// CONTRACT; every predicted behavior is CONFIRMED or REFUTED by probing the live oracle. Precision and
// fabrication come from the server (not a judge); recall is against the oracle's known hidden logic.
//
//   node cloner/logic-oracle-bench.js --contract                 # emit the contract (feed to inference)
//   node cloner/logic-oracle-bench.js --predictions preds.json   # boot oracle, probe, score
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { createOracle, ORACLE } from "./lib/oracle-api.js";
import { runProbe, matchesOracleBehavior } from "./lib/prober.js";

export async function withOracle(fn) {
  const server = createOracle();
  await new Promise((r) => server.listen(0, r));
  const base = `http://localhost:${server.address().port}`;
  try { return await fn(base); } finally { server.close(); }
}

const r3 = (x) => +x.toFixed(3);
// empirical probeability: a hidden behavior is "probeable" iff probing its OWN ground-truth prediction
// returns a non-inconclusive verdict. This is the instrument's expressive ceiling, MEASURED not asserted.
export async function measureProbeability() {
  return withOracle(async (base) => {
    const out = {};
    for (const [name, resource] of Object.entries(ORACLE)) {
      const s = new Set();
      for (const h of resource.hidden) { const v = await runProbe(h, base, resource); if (v.verdict !== "inconclusive") s.add(h.id); }
      out[name] = s;
    }
    return out;
  });
}

// Score predictions against the live oracle with HONEST metrics (audit B1–B6):
//  - precision is TRUTH-GROUNDED (confirmed AND matches a real behavior), decomposed into confirm/refute
//  - coverage + inconclusiveRate are first-class (abstention can't hide errors)
//  - recallAll (full denominator) is primary; recallProbeable uses the EMPIRICAL probeable set, labeled
//  - summary is MICRO-averaged (pooled counts), not a macro mean
export async function scorePredictions(predsByResource, probeable) {
  const probeSet = probeable || (await measureProbeability());
  return withOracle(async (base) => {
    const per = {};
    for (const [name, resource] of Object.entries(ORACLE)) {
      const results = [];
      for (const p of predsByResource[name] || []) results.push({ ...p, ...(await runProbe(p, base, resource)), truth: matchesOracleBehavior(p, resource.hidden) || null });
      const by = (verdict, real) => results.filter((r) => r.verdict === verdict && (real === undefined || !!r.truth === real));
      const trueConfirm = by("confirmed", true), falseConfirm = by("confirmed", false);
      const trueRefute = by("refuted", false), falseRefute = by("refuted", true);
      const inconclusive = results.filter((r) => r.verdict === "inconclusive");
      const ruled = trueConfirm.length + falseConfirm.length + trueRefute.length + falseRefute.length;
      const covered = new Set(trueConfirm.map((c) => c.truth.id));
      const probeableIds = probeSet[name] || new Set();
      const probeableReal = resource.hidden.filter((h) => probeableIds.has(h.id)).length;
      const coveredProbeable = [...covered].filter((id) => probeableIds.has(id)).length;
      per[name] = {
        predictions: results.length, confirmed: trueConfirm.length + falseConfirm.length, refuted: trueRefute.length + falseRefute.length, inconclusive: inconclusive.length,
        trueConfirm: trueConfirm.length, falseConfirm: falseConfirm.length, trueRefute: trueRefute.length, falseRefute: falseRefute.length,
        confirmPrecision: trueConfirm.length + falseConfirm.length ? r3(trueConfirm.length / (trueConfirm.length + falseConfirm.length)) : null, // load-bearing: of CONFIRMED, how many real
        refutePrecision: trueRefute.length + falseRefute.length ? r3(trueRefute.length / (trueRefute.length + falseRefute.length)) : null,
        coverage: results.length ? r3(ruled / results.length) : 0, // ruled / predicted — abstention is visible
        inconclusiveRate: results.length ? r3(inconclusive.length / results.length) : 0,
        oracleBehaviors: resource.hidden.length, covered: covered.size, coveredIds: [...covered],
        recallAll: resource.hidden.length ? r3(covered.size / resource.hidden.length) : 0, // PRIMARY — full denominator
        probeableBehaviors: probeableReal, recallProbeable: probeableReal ? r3(coveredProbeable / probeableReal) : null, // instrument ceiling (labeled)
        falseConfirmations: falseConfirm.length, results,
      };
    }
    const names = Object.keys(per), pool = (k) => names.reduce((s, n) => s + (per[n][k] || 0), 0);
    const tc = pool("trueConfirm"), fc = pool("falseConfirm"), tr = pool("trueRefute"), fr = pool("falseRefute");
    return { perResource: per, summary: { // MICRO-averaged (pooled)
      confirmPrecision: tc + fc ? r3(tc / (tc + fc)) : null, refutePrecision: tr + fr ? r3(tr / (tr + fr)) : null,
      recallAll: pool("oracleBehaviors") ? r3(pool("covered") / pool("oracleBehaviors")) : 0,
      recallProbeable: pool("probeableBehaviors") ? r3(names.reduce((s, n) => s + Math.min(per[n].covered, per[n].probeableBehaviors), 0) / pool("probeableBehaviors")) : null,
      coverage: pool("predictions") ? r3((tc + fc + tr + fr) / pool("predictions")) : 0,
      inconclusiveRate: pool("predictions") ? r3(pool("inconclusive") / pool("predictions")) : 0,
      confirmed: pool("confirmed"), refuted: pool("refuted"), inconclusive: pool("inconclusive"), falseConfirmations: fc } };
  });
}

// the oracle's OWN hidden behaviors expressed as predictions — a perfect predictor; probing these must
// all CONFIRM (self-consistency of oracle + prober).
export const oracleTruth = () => Object.fromEntries(Object.entries(ORACLE).map(([n, r]) => [n, r.hidden.map((h) => ({ ...h }))]));

async function main() {
  const a = process.argv.slice(2);
  if (a.includes("--contract")) {
    process.stdout.write(JSON.stringify(Object.fromEntries(Object.entries(ORACLE).map(([n, r]) => [n, r.contract])), null, 2) + "\n");
    return;
  }
  const pi = a.indexOf("--predictions");
  const isSelfCheck = pi < 0;
  const preds = pi >= 0 ? JSON.parse(fs.readFileSync(a[pi + 1], "utf8")) : oracleTruth();
  if (isSelfCheck) console.log("⚠ SELF-CONSISTENCY CHECK (oracle's own truth as predictions — NOT a capability score)\n");
  const { perResource, summary } = await scorePredictions(preds);
  for (const [n, r] of Object.entries(perResource)) console.log(`${n}: confirmP=${r.confirmPrecision} recallAll=${r.recallAll} (covered ${r.covered}/${r.oracleBehaviors}, probeable ${r.probeableBehaviors}) coverage=${r.coverage} falseConf=${r.falseConfirmations} [C${r.confirmed}/R${r.refuted}/?${r.inconclusive}]`);
  console.log(`\nHONEST: confirm-precision=${summary.confirmPrecision} refute-precision=${summary.refutePrecision} recallAll=${summary.recallAll} recallProbeable=${summary.recallProbeable} coverage=${summary.coverage} inconclusive-rate=${summary.inconclusiveRate} false-confirmations=${summary.falseConfirmations}`);
  const oi = a.indexOf("--out");
  if (oi >= 0) fs.writeFileSync(a[oi + 1], JSON.stringify({ summary, perResource }, null, 2));
}

const isMain = process.argv[1] && (() => { try { return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]); } catch { return false; } })();
if (isMain) main().catch((e) => { console.error(e); process.exit(1); });
