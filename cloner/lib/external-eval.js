// EXTERNAL-VALIDITY SCORING — deterministic, no judge. Scores predictions against an INDEPENDENT
// answer key and measures the PROBER by comparing its live verdicts to that key. Rebuilt (audit A1–A7)
// for honest metrics: the HEADLINE is MECHANISM-EXACT (type+target); the mechanism-blind "server-
// controlled" collapse is reported ONLY as a clearly-labeled secondary view (it launders predict-
// transform-vs-truth-computed). Precision is deduped; recallAll (full denominator) is primary;
// confirm/refute precision are decomposed; coverage + inconclusive are first-class.

import { strictKey, coarseKey } from "./vocab.js"; // ONE shared vocabulary (synonyms folded) — audit D1-voc
const r = (x) => Math.round(x * 1000) / 1000;
const dedupeByKey = (list, keyfn) => { const seen = new Set(), out = []; for (const x of list) { const k = keyfn(x); if (!seen.has(k)) { seen.add(k); out.push(x); } } return out; };
const listByKey = (arr, keyfn) => { const m = new Map(); for (const a of arr) { const k = keyfn(a); (m.get(k) || m.set(k, []).get(k)).push(a); } return m; };

function recallPrecision(predictions, answerKey, keyfn) {
  const akByKey = listByKey(answerKey, keyfn);             // key → LIST (no last-write shadowing, A3)
  const dedupPreds = dedupeByKey(predictions, keyfn);      // dedup predictions (A2)
  const matchedIds = new Set();
  let matchedPreds = 0;
  for (const p of dedupPreds) { const list = akByKey.get(keyfn(p)); if (list?.length) { matchedPreds++; for (const a of list) matchedIds.add(a.id); } }
  const probeable = answerKey.filter((a) => a.type !== "un-probeable");
  const matchedProbeable = probeable.filter((a) => matchedIds.has(a.id)).length;
  return {
    matched: matchedIds.size, dedupPredCount: dedupPreds.length, matchedPreds, probeableSize: probeable.length, matchedProbeable,
    recallAll: answerKey.length ? r(matchedIds.size / answerKey.length) : 0,
    recallProbeable: probeable.length ? r(matchedProbeable / probeable.length) : 0,
    precision: dedupPreds.length ? r(matchedPreds / dedupPreds.length) : 0,
  };
}

// recall/precision of predictions vs the independent answer key. answerKey entries: { id, type, target }.
export function matchByTypeTarget(predictions, answerKey) {
  const strict = recallPrecision(predictions, answerKey, strictKey);  // HEADLINE
  const coarse = recallPrecision(predictions, answerKey, coarseKey);  // labeled secondary
  return {
    answerKeySize: answerKey.length, unprobeableSize: answerKey.length - strict.probeableSize, predictionCount: predictions.length,
    matched: strict.matched, matchedProbeable: strict.matchedProbeable, probeableSize: strict.probeableSize,
    matchedPreds: strict.matchedPreds, dedupPredCount: strict.dedupPredCount, // for micro-averaged precision
    recallAll: strict.recallAll, recallProbeable: strict.recallProbeable, precisionVsTruth: strict.precision, // mechanism-exact
    mechanismBlind: { recallAll: coarse.recallAll, recallProbeable: coarse.recallProbeable, precisionVsTruth: coarse.precision }, // server-controlled collapse — do NOT headline
  };
}

// PROBER accuracy — decomposed. confirm-precision (of CONFIRMED, how many real) is load-bearing; refute-
// precision separate; coverage + inconclusiveRate first-class so abstention can't hide errors (A4,A5).
// A false-confirm is split: a mechanism-MISLABEL (still a server-control behavior on that field) vs a
// TRUE fabrication (no behavior at all) — so the collapse informs interpretation without inflating (A6).
export function proberAgreement(verdicts, answerKey) {
  const strictHas = listByKey(answerKey, strictKey), coarseHas = listByKey(answerKey, coarseKey);
  let tc = 0, fc = 0, tr = 0, fr = 0, inc = 0, mislabel = 0, trueFab = 0;
  const cases = [];
  for (const v of verdicts) {
    if (v.verdict === "inconclusive") { inc++; continue; }
    const truth = strictHas.has(strictKey(v)), coarseTruth = coarseHas.has(coarseKey(v));
    if (v.verdict === "confirmed") {
      if (truth) tc++;
      else { fc++; if (coarseTruth) { mislabel++; cases.push({ ...v, error: "mechanism-mislabel" }); } else { trueFab++; cases.push({ ...v, error: "false-confirmation" }); } }
    } else if (v.verdict === "refuted") { if (truth) { fr++; cases.push({ ...v, error: "false-refutation" }); } else tr++; }
  }
  const ruled = tc + fc + tr + fr, total = ruled + inc;
  return {
    ruled, total, trueConfirm: tc, falseConfirm: fc, trueRefute: tr, falseRefute: fr, inconclusive: inc,
    confirmPrecision: tc + fc ? r(tc / (tc + fc)) : null, // headline — of CONFIRMED, how many real
    refutePrecision: tr + fr ? r(tr / (tr + fr)) : null,
    coverage: total ? r(ruled / total) : 0,
    inconclusiveRate: total ? r(inc / total) : 0,
    falseConfirmations: fc, mechanismMislabels: mislabel, trueFabrications: trueFab, // mislabel = still server-controlled; trueFab = no behavior
    cases,
  };
}
