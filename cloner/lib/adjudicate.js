// ADJUDICATE — ground truth must not be ONE unaudited LLM read (audit G1/G2). Given ≥2 independent
// readers' answer keys, this reports inter-rater agreement, folds vocabulary synonyms, and splits
// behaviors into AGREED (all readers) vs DISPUTED (some readers) — the disputed set is surfaced for
// adjudication BEFORE scoring, rather than silently trusted. Nothing disputed becomes ground truth
// until resolved, so a single reader's miss can't lower the denominator unchallenged.
import { strictKey } from "./vocab.js";

// keys = array of answer-key arrays (one per reader). Each entry: { id?, type, target }.
export function adjudicate(keys) {
  const readers = keys.length;
  const byKey = new Map(); // canonical key → { key, readers:Set, entry }
  keys.forEach((key, ri) => {
    for (const e of key) {
      const k = strictKey(e);
      if (!byKey.has(k)) byKey.set(k, { key: k, readers: new Set(), type: e.type, target: e.target ?? e.whenField ?? "-" });
      byKey.get(k).readers.add(ri);
    }
  });
  const all = [...byKey.values()];
  const agreed = all.filter((b) => b.readers.size === readers);
  const disputed = all.filter((b) => b.readers.size > 0 && b.readers.size < readers).map((b) => ({ ...b, presentIn: b.readers.size, readers: undefined }));
  const r = (x) => Math.round(x * 1000) / 1000;
  return {
    readers,
    agreement: all.length ? r(agreed.length / all.length) : 1, // Jaccard: behaviors all readers share / union
    agreedCount: agreed.length, disputedCount: disputed.length, unionCount: all.length,
    // AGREED entries become ground truth immediately; DISPUTED must be resolved by the adjudicator first
    adjudicated: agreed.map((b, i) => ({ id: `adj-${i}`, type: b.type, target: b.target })),
    disputed, // [{ key, type, target, presentIn }] — surface for human/tiebreak resolution
  };
}
