// Positional bucket key shared by the style-token GRADER (checker/lib/diff.js) and the CSS
// RECOVERY (cloner/lib/styles.js). Both must agree on the exact same joint 4-flag cell so a
// recovered positional override lands in the exact bucket the grader asserts. Leaf module (no
// imports) — safe to import from either side with no cycle.
//
//   sf = this element is the FIRST element-child of its parent
//   sl = this element is the LAST element-child of its parent
//   pf = this element's PARENT is a first element-child of the grandparent
//   pl = this element's PARENT is a last element-child of the grandparent
//
// Returns a single combined token, e.g. "@sf,pl" — or "" when the element has no positional
// distinction (the generic/base case).
export function posSuffix(isFirst, isLast, parentIsFirst, parentIsLast) {
  const t = [];
  if (isFirst) t.push("sf");
  if (isLast) t.push("sl");
  if (parentIsFirst) t.push("pf");
  if (parentIsLast) t.push("pl");
  return t.length ? "@" + t.join(",") : "";
}

// Turn a joint posSuffix token into a CSS selector that matches EXACTLY the grader's cell — no
// more, no less. The grader's cells are mutually exclusive (each element has exactly one
// sf/sl/pf/pl tuple), but a naive `.foo:first-child` is a SUBSET match that also catches
// `@sf,pl` / `@sf,pf` elements, leaking an @sf override onto cells whose real value is the base.
// So we pin every flag: PRESENT → the positive pseudo, ABSENT → its negation. Parent flags use
// the CHILD combinator `>` (the grader's pf/pl is the DIRECT parent only). This makes each
// override apply to one cell and one cell only, so cells without an override fall through to the
// base rule — exactly the grader's model.
// e.g. posSelector(".c", "@sf,pl") ->
//   ":not(:first-child):last-child > .c:first-child:not(:last-child)"
export function posSelector(sel, suf) {
  const flags = new Set(String(suf).replace(/^@/, "").split(",").filter(Boolean));
  const self = sel + (flags.has("sf") ? ":first-child" : ":not(:first-child)") + (flags.has("sl") ? ":last-child" : ":not(:last-child)");
  const parent = (flags.has("pf") ? ":first-child" : ":not(:first-child)") + (flags.has("pl") ? ":last-child" : ":not(:last-child)");
  return `${parent} > ${self}`;
}
