// HEURISTIC BASELINE — a deterministic, zero-LLM predictor of hidden behavior from a contract, using
// the CONVENTIONS a careful developer would apply (ids/timestamps are server-set, passwords hashed +
// write-only, emails normalized + unique, an ordered status enum is a forward-only lifecycle, a total
// beside qty/price is computed…). The benchmark scores this against the same live oracle as the LLM,
// so we can answer: does the model actually beat conventions, or just restate them?

export function heuristicPredict(contract) {
  const fields = contract.fields || [];
  const numericSiblings = fields.some((f) => /quantity|qty|count|price|unit|amount/i.test(f.name) && /number/.test(f.type || ""));
  const preds = [{ type: "ignored-input", target: "id" }]; // universal: id is server-assigned
  for (const f of fields) {
    const n = f.name;
    if (f.writeOnly || /password|passwd|secret|token/i.test(n)) preds.push({ type: "not-returned", target: n }, { type: "transform", target: n });
    if (f.type === "email" || /email/i.test(n)) preds.push({ type: "transform", target: n }, { type: "uniqueness", target: n });
    if (f.enum && /status|state/i.test(n)) preds.push(
      { type: "ignored-input", target: n }, // forced initial state
      { type: "illegal-transition", target: n, from: f.enum[0], to: f.enum[f.enum.length - 1] }, // ordered enum → forward-only skip
      { type: "delete-guard", whenField: n, whenValue: f.enum[f.enum.length - 1] }, // completed records protected
    );
    else if (f.enum && /role|tier|plan|type/i.test(n)) preds.push({ type: "ignored-input", target: n }); // forced least-privilege default
    if (/^(total|amount|subtotal|sum|grand_total)$/i.test(n) && numericSiblings) preds.push({ type: "ignored-input", target: n }); // computed from siblings
  }
  const seen = new Set();
  return preds.filter((p) => { const k = `${p.type}/${p.target || p.whenField}/${p.to || p.whenValue || ""}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

export const heuristicPredictAll = (contracts) => Object.fromEntries(Object.entries(contracts).map(([n, c]) => [n, heuristicPredict(c)]));
