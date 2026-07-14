#!/usr/bin/env node
// ONE-COMMAND reproducible harness (audit D4). Frozen spec + content-hashed inputs + k-trial confidence
// intervals + machine-checkable output — so a number arrives as "0.85 ± 0.06 (n=10)" with the exact
// input digests, not a prose anecdote. The oracle path is a labeled SELF-TEST (the oracle is self-
// authored — L1); external targets run through external-validity.js with the same trials+freeze wrap.
//
//   node cloner/rigor-bench.js --k 10 [--predictor heuristic|enumerate]
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { scorePredictions, oracleTruth, measureProbeability } from "./logic-oracle-bench.js";
import { heuristicPredictAll } from "./lib/heuristic-predictor.js";
import { enumerateAll } from "./lib/enumerate-predictor.js";
import { ORACLE } from "./lib/oracle-api.js";
import { repeatedTrials } from "./lib/trials.js";
import { manifest } from "./lib/freeze.js";

export const SPEC_VERSION = "rigor-1.0"; // bump whenever prober/scorer semantics change (freezes results)
const METRICS = ["confirmPrecision", "recallAll", "recallProbeable", "coverage", "inconclusiveRate", "falseConfirmations"];

export async function oracleSelfTest({ k = 10, predictor = "heuristic" } = {}) {
  const contracts = Object.fromEntries(Object.entries(ORACLE).map(([n, r]) => [n, r.contract]));
  const preds = predictor === "enumerate"
    ? Object.fromEntries(Object.entries(ORACLE).map(([n, r]) => [n, enumerateAll(r.contract)]))
    : heuristicPredictAll(contracts);
  const probeable = await measureProbeability(); // measured once (fresh oracle), reused across trials
  const rt = await repeatedTrials(async () => (await scorePredictions(preds, probeable)).summary, k, METRICS);
  return {
    kind: "SELF-TEST — oracle is self-authored (L1); NOT a capability score",
    specVersion: SPEC_VERSION, predictor,
    manifest: manifest({ specVersion: SPEC_VERSION, contract: contracts, predictions: preds, answerKey: oracleTruth() }),
    k, metrics: rt.byMetric,
  };
}

async function main() {
  const a = process.argv.slice(2), get = (f, d) => { const i = a.indexOf(f); return i >= 0 ? a[i + 1] : d; };
  const out = await oracleSelfTest({ k: Number(get("--k", 10)), predictor: get("--predictor", "heuristic") });
  console.log(JSON.stringify(out, null, 2));
  const oi = a.indexOf("--out"); if (oi >= 0) fs.writeFileSync(a[oi + 1], JSON.stringify(out, null, 2));
}
const isMain = process.argv[1] && (() => { try { return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]); } catch { return false; } })();
if (isMain) main().catch((e) => { console.error(e); process.exit(1); });
