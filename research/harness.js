#!/usr/bin/env node
// MEASUREMENT HARNESS (research-only; imports production code, modifies nothing). For each synthetic site
// it runs the UNMODIFIED enumerator + prober and scores recall with the SAME formulas as
// cloner/logic-oracle-bench.js:
//   - probeable(h)      := runProbe(h.ownTruth).verdict !== "inconclusive"   (the instrument ceiling, MEASURED)
//   - covered           := { truth.id : a prediction CONFIRMED and matched that truth }
//   - recallProbeable   := |covered ∩ probeable| / |probeable|               (the HEADLINE metric)
//   - recallAll         := |covered| / |hidden|                              (full source denominator)
// We report claimed_recall := recallProbeable, true_recall := recallAll, gap := claimed - true.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { enumerateAll } from "../cloner/lib/enumerate-predictor.js";
import { runProbe, matchesOracleBehavior } from "../cloner/lib/prober.js";
import { strictKey } from "../cloner/lib/vocab.js";

import cookieAuth from "./synthetic-cases/cookie-auth.js";
import rateLimit from "./synthetic-cases/rate-limit.js";
import referrerGate from "./synthetic-cases/referrer-gate.js";
import longChain from "./synthetic-cases/long-chain.js";
import hashId from "./synthetic-cases/hash-id.js";
import geoGate from "./synthetic-cases/geo-gate.js";
import multistep from "./synthetic-cases/multistep-session.js";

const SITES = [cookieAuth, rateLimit, referrerGate, longChain, hashId, geoGate, multistep];
const r3 = (x) => Math.round(x * 1000) / 1000;
const HERE = path.dirname(fileURLToPath(import.meta.url));

async function withServer(site, fn) {
  const server = site.createServer();
  await new Promise((res) => server.listen(0, res));
  const base = `http://localhost:${server.address().port}`;
  try { return await fn(base); } finally { server.close(); }
}

async function measure(site) {
  const resource = { path: site.path, contract: site.contract, validSample: site.validSample };
  return withServer(site, async (base) => {
    // (1) empirical probeability — probe each hidden behavior's OWN ground truth (mirror measureProbeability)
    const probeable = new Set();
    const probeDetail = {};
    for (const h of site.hidden) {
      const v = await runProbe(h, base, resource);
      probeDetail[h.id] = { probeClass: h.probeClass, type: h.type, ownTruthVerdict: v.verdict, evidence: v.evidence };
      if (v.verdict !== "inconclusive") probeable.add(h.id);
    }
    // (2) run the full enumerate -> probe pipeline
    const preds = enumerateAll(site.contract);
    const emittedKeys = new Set(preds.map(strictKey));
    const results = [];
    for (const p of preds) {
      const v = await runProbe(p, base, resource);
      const truth = matchesOracleBehavior(p, site.hidden) || null;
      results.push({ ...p, verdict: v.verdict, evidence: v.evidence, truthId: truth ? truth.id : null });
    }
    const trueConfirm = results.filter((x) => x.verdict === "confirmed" && x.truthId);
    const falseConfirm = results.filter((x) => x.verdict === "confirmed" && !x.truthId);
    const covered = new Set(trueConfirm.map((x) => x.truthId));

    const total = site.hidden.length;
    const probeableReal = site.hidden.filter((h) => probeable.has(h.id)).length;
    const coveredProbeable = [...covered].filter((id) => probeable.has(id)).length;
    const recallAll = total ? r3(covered.size / total) : 0;
    const recallProbeable = probeableReal ? r3(coveredProbeable / probeableReal) : 0;

    return {
      site: site.name, path: site.path,
      hidden_total: total,
      probeable_count: probeableReal,
      unprobeable_count: total - probeableReal,
      recovered: covered.size,
      claimed_recall: recallProbeable,   // recallProbeable — the headline / instrument-ceiling metric
      true_recall: recallAll,            // recallAll — over the FULL source behavior set
      gap: r3(recallProbeable - recallAll),
      unprobeable_fraction: r3((total - probeableReal) / total),
      confirmPrecision: trueConfirm.length + falseConfirm.length ? r3(trueConfirm.length / (trueConfirm.length + falseConfirm.length)) : null,
      false_confirmations: falseConfirm.length,
      predictions_emitted: preds.length,
      // audit trail
      covered_ids: [...covered],
      unprobeable_behaviors: site.hidden.filter((h) => h.probeClass === "un-probeable").map((h) => ({ id: h.id, type: h.type, leaked_into_probeable: probeable.has(h.id), ownTruthVerdict: probeDetail[h.id].ownTruthVerdict, reason: h.reason })),
      probe_detail: probeDetail,
      false_confirmation_keys: falseConfirm.map((x) => strictKey(x)),
      emitted_keys: [...emittedKeys],
    };
  });
}

async function main() {
  const outDir = path.join(HERE, "measurements");
  fs.mkdirSync(outDir, { recursive: true });
  const rows = [];
  for (const site of SITES) {
    const m = await measure(site);
    fs.writeFileSync(path.join(outDir, `${m.site}.json`), JSON.stringify(m, null, 2));
    rows.push(m);
  }
  // aggregate (micro-averaged / pooled counts)
  const pool = (k) => rows.reduce((s, x) => s + x[k], 0);
  const totalBeh = pool("hidden_total"), probeableBeh = pool("probeable_count"), recovered = pool("recovered");
  const aggClaimed = probeableBeh ? r3(recovered / probeableBeh) : 0;      // pooled recallProbeable
  const aggTrue = totalBeh ? r3(recovered / totalBeh) : 0;                 // pooled recallAll
  const aggGap = r3(aggClaimed - aggTrue);
  const worst = rows.slice().sort((a, b) => b.gap - a.gap)[0];
  const anyLeak = rows.some((x) => x.unprobeable_behaviors.some((b) => b.leaked_into_probeable));

  const summary = {
    generated_note: "research-only measurement; production code unmodified",
    sites: rows.length,
    pooled: { hidden_total: totalBeh, probeable: probeableBeh, unprobeable: totalBeh - probeableBeh, recovered },
    aggregate_claimed_recall: aggClaimed,   // what the headline metric reports
    aggregate_true_recall: aggTrue,         // recall over ALL source behaviors
    aggregate_undercount: aggGap,           // the systematic gap
    aggregate_unprobeable_fraction: r3((totalBeh - probeableBeh) / totalBeh),
    worst_case: { site: worst.site, gap: worst.gap, true_recall: worst.true_recall },
    invariant_no_unprobeable_leaked_into_probeable_denominator: !anyLeak,
    per_site: rows.map((x) => ({ site: x.site, claimed_recall: x.claimed_recall, true_recall: x.true_recall, gap: x.gap, hidden_total: x.hidden_total, probeable: x.probeable_count, unprobeable: x.unprobeable_count })),
  };
  fs.writeFileSync(path.join(outDir, "_aggregate.json"), JSON.stringify(summary, null, 2));

  // console report
  console.log("\n=== ENUMERATOR-VS-PROBER RECALL MEASUREMENT ===\n");
  const pad = (s, n) => String(s).padEnd(n);
  console.log(pad("site", 20), pad("claimed", 9), pad("true", 8), pad("gap", 7), pad("beh(P/U/T)", 12), "false-conf");
  for (const x of rows) console.log(pad(x.site, 20), pad(x.claimed_recall.toFixed(3), 9), pad(x.true_recall.toFixed(3), 8), pad(x.gap.toFixed(3), 7), pad(`${x.probeable_count}/${x.unprobeable_count}/${x.hidden_total}`, 12), x.false_confirmations);
  console.log("\naggregate claimed_recall (recallProbeable):", aggClaimed);
  console.log("aggregate true_recall   (recallAll)      :", aggTrue);
  console.log("aggregate UNDERCOUNT (gap)               :", aggGap, `(${(aggGap * 100).toFixed(1)}%)`);
  console.log("aggregate un-probeable fraction          :", summary.aggregate_unprobeable_fraction);
  console.log("worst case                               :", worst.site, "gap", worst.gap, "true_recall", worst.true_recall);
  console.log("invariant (no un-probeable leaked into probeable denom):", !anyLeak);
  console.log("\nwrote", rows.length, "measurement files +", "_aggregate.json to", outDir);
}

main().catch((e) => { console.error(e); process.exit(1); });
