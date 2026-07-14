// FREEZE — content-address the inputs so a result is reproducible and pre-registration is verifiable
// (audit P1/P2/R2). A run stamps the sha256 of its (contract, predictions, answerKey); anyone can
// recompute the digests and confirm the exact inputs — no "committed before the key" on trust alone.
import crypto from "node:crypto";

// canonical JSON: object keys sorted recursively so semantically-equal inputs hash identically
export function canonicalJSON(v) {
  if (Array.isArray(v)) return `[${v.map(canonicalJSON).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canonicalJSON(v[k])).join(",")}}`;
  return JSON.stringify(v ?? null);
}
export const digest = (obj) => crypto.createHash("sha256").update(canonicalJSON(obj)).digest("hex").slice(0, 16);

// a manifest binding a run to its exact inputs + the frozen spec version
export function manifest({ specVersion, contract, predictions, answerKey, target }) {
  return {
    specVersion, target: target || null,
    digests: {
      contract: contract ? digest(contract) : null,
      predictions: predictions ? digest(predictions) : null,
      answerKey: answerKey ? digest(answerKey) : null,
    },
  };
}
