// MAX-AGGRESSIVE ENUMERATOR — predict EVERY probeable behavior for every field, deliberately with no
// restraint. Alone it's terrible (mostly wrong). But paired with probe-verification it's the point:
// if verification prunes fabrications for free, you should cast the widest possible net and let the
// live server keep only what's real. This is the aggressive end of the precision/recall sweep.
export function enumerateAll(contract) {
  const fields = contract.fields || [];
  const preds = [];
  for (const target of ["id", ...fields.map((f) => f.name)]) {
    preds.push({ type: "ignored-input", target }, { type: "uniqueness", target }, { type: "not-returned", target }, { type: "transform", target }, { type: "rejected-value", target });
  }
  for (const f of fields) if (f.enum && f.enum.length > 1) {
    preds.push({ type: "illegal-transition", target: f.name, from: f.enum[0], to: f.enum[f.enum.length - 1] });
    preds.push({ type: "delete-guard", whenField: f.name, whenValue: f.enum[f.enum.length - 1] });
  }
  return preds;
}
