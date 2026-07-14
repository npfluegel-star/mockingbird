#!/usr/bin/env node
// EXTERNAL-VALIDITY RUN — probe the pre-registered predictions against the LIVE independent target and
// score them against the source-derived answer key. Deterministic scoring, per-resource (so a field
// name shared across resources can't cross-match). Emits RESULTS.md with the honest verdict.
//
//   node cloner/external-validity.js --base <live-api> --dir <extval-dir> [--authorized]
import fs from "node:fs";
import path from "node:path";
import { verifyCandidates } from "./lib/verify.js";
import { matchByTypeTarget, proberAgreement } from "./lib/external-eval.js";

// real valid POST bodies for escuelajs (FK ids + url arrays synth can't guess)
const VALID_SAMPLES = {
  products: { title: "Probe Widget", price: 19, description: "a probe product", categoryId: 1, images: ["https://placehold.co/600x400"] },
  users: { name: "Probe User", email: "probe@example.com", password: "password123", avatar: "https://placehold.co/100" },
  categories: { name: "Probe Category", image: "https://placehold.co/600x400" },
};

async function main() {
  const a = process.argv.slice(2);
  const get = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
  const base = get("--base", "https://api.escuelajs.co/api/v1");
  const dir = get("--dir", path.join(process.env.HOME, "mb-scratch", "extval"));
  const contract = JSON.parse(fs.readFileSync(path.join(dir, "contract.json"), "utf8"));
  const predictions = JSON.parse(fs.readFileSync(path.join(dir, "predictions.json"), "utf8"));
  const answerKey = JSON.parse(fs.readFileSync(path.join(dir, "answerkey.json"), "utf8"));
  const samplesPath = path.join(dir, "samples.json"); // target-specific real POST bodies (optional)
  const SAMPLES = fs.existsSync(samplesPath) ? JSON.parse(fs.readFileSync(samplesPath, "utf8")) : VALID_SAMPLES;

  const perResource = {}; const allVerdicts = [];
  for (const [name, c] of Object.entries(contract)) {
    const res = { name, path: c.path, fields: c.fields, validSample: SAMPLES[name] };
    const preds = predictions[name] || [];
    const ak = answerKey.filter((e) => e.resource === name);
    const verdicts = (await verifyCandidates(preds, res, base, { throttleMs: 120 })).map((v) => ({ ...v, resource: name })); // polite spacing for live targets
    allVerdicts.push(...verdicts);
    perResource[name] = { match: matchByTypeTarget(preds, ak), agree: proberAgreement(verdicts, ak), verdicts, answerKey: ak };
  }
  fs.writeFileSync(path.join(dir, "verdicts.json"), JSON.stringify(allVerdicts, null, 2));

  // aggregate
  const names = Object.keys(perResource);
  const sum = (path2) => names.reduce((s, n) => s + path2(perResource[n]), 0);
  const akTotal = sum((r) => r.match.answerKeySize), akProbeable = sum((r) => r.match.probeableSize);
  const matched = sum((r) => r.match.matched), matchedProbeable = sum((r) => r.match.matchedProbeable);
  const matchedPreds = sum((r) => r.match.matchedPreds), dedupPreds = sum((r) => r.match.dedupPredCount);
  const trueC = sum((r) => r.agree.trueConfirm), falseC = sum((r) => r.agree.falseConfirm), trueR = sum((r) => r.agree.trueRefute), falseR = sum((r) => r.agree.falseRefute);
  const inc = sum((r) => r.agree.inconclusive), ruled = trueC + falseC + trueR + falseR, total = ruled + inc;
  const r3 = (x) => Math.round(x * 1000) / 1000;
  const agg = { // HONEST metrics — mechanism-exact headline, decomposed, coverage-aware (audit A-block)
    answerKeySize: akTotal, probeable: akProbeable, unprobeable: akTotal - akProbeable,
    recallAll: akTotal ? r3(matched / akTotal) : 0, // PRIMARY — full source denominator
    recallProbeable: akProbeable ? r3(matchedProbeable / akProbeable) : 0, // instrument ceiling (key-tagged)
    precisionVsTruth: dedupPreds ? r3(matchedPreds / dedupPreds) : 0, // deduped, mechanism-exact
    confirmPrecision: (trueC + falseC) ? r3(trueC / (trueC + falseC)) : null, // of CONFIRMED, how many real
    refutePrecision: (trueR + falseR) ? r3(trueR / (trueR + falseR)) : null,
    coverage: total ? r3(ruled / total) : 0, inconclusiveRate: total ? r3(inc / total) : 0,
    falseConfirmations: falseC, mechanismMislabels: sum((r) => r.agree.mechanismMislabels), trueFabrications: sum((r) => r.agree.trueFabrications),
    falseRefutations: falseR, trueConfirmations: trueC, trueRefutations: trueR,
  };
  fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify({ agg, perResource }, null, 2));
  console.log(JSON.stringify(agg, null, 2));
  return { agg, perResource };
}

if (import.meta.url === `file://${process.argv[1]}` || (() => { try { return fs.realpathSync(new URL(import.meta.url).pathname) === fs.realpathSync(process.argv[1]); } catch { return false; } })()) main().catch((e) => { console.error(e); process.exit(1); });

export { main };
