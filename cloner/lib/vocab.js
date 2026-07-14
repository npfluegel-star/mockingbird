// ONE behavior vocabulary, shared by every predictor AND every ground-truth source (audit D1-voc).
// Without this, a correct prediction is scored as a MISS purely because the answer key spelled the
// same behavior differently (heuristic emits `illegal-transition`/`delete-guard`; synthetic twins wrote
// `transition`/`guard`). `canonical()` folds pure naming synonyms; `family()` is the mechanism-blind
// collapse (a black-box probe can't tell these apart) used ONLY for the labeled secondary view.

export const CANONICAL_TYPES = ["ignored-input", "uniqueness", "not-returned", "transform", "illegal-transition", "delete-guard", "rejected-value", "un-probeable"];

// pure renames of the SAME behavior — safe to fold for mechanism-EXACT matching
const SYNONYMS = {
  transition: "illegal-transition", "state-transition": "illegal-transition", "illegal_transition": "illegal-transition",
  guard: "delete-guard", "delete_guard": "delete-guard", "deletion-guard": "delete-guard",
  "not_returned": "not-returned", "write-only": "not-returned", writeonly: "not-returned",
  "forced-default": "ignored-input", "server-default": "ignored-input", // server forces value, client ignored = same observable+mechanism
  "side-effect": "un-probeable", "side_effect": "un-probeable", webhook: "un-probeable", email: "un-probeable", // no single-request probe reaches these
};
export const canonical = (t) => SYNONYMS[t] || t;

// mechanism-blind family: distinct server-control mechanisms a black-box probe cannot separate.
// Used ONLY for the clearly-labeled coarse view — never the headline.
const SERVER_CONTROLLED = new Set(["ignored-input", "computed", "server-set", "transform"]);
export const family = (t) => (SERVER_CONTROLLED.has(canonical(t)) ? "server-controlled" : canonical(t));

const targetOf = (b) => b.target || b.whenField || "-";
export const strictKey = (b) => `${canonical(b.type)}/${targetOf(b)}`; // mechanism-exact, synonym-folded
export const coarseKey = (b) => `${family(b.type)}/${targetOf(b)}`;    // mechanism-blind
