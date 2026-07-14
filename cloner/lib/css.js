// Compile a recovered stylesheet (stylesheet.json) into a CSS string. Shared by the one-shot
// brief (oneshot.js) and the deterministic stitcher (stitch.js) — the stitcher embeds this
// verbatim into the generated server, so even a 500KB design system is handled by CODE, never
// by a build agent.

// graded + layout-helpful props to compile (skip width/height/position which would over-
// constrain a responsive rebuild; marginTop is graded so keep it).
export const EMIT_PROPS = [
  "display", "appearance", "boxSizing", "flexDirection", "flexWrap", "alignItems", "justifyContent", "gap", "gridTemplateColumns",
  "color", "backgroundColor",
  "borderTopWidth", "borderTopStyle", "borderTopColor",
  "borderBottomWidth", "borderBottomStyle", "borderBottomColor",
  "borderRadius", "boxShadow",
  "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "textAlign", "textTransform", "textDecorationLine",
  "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "marginTop",
];
const kebab = (p) => p.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());

// Keep the output bounded on very large sites: budget rules by IMPORTANCE. Base rules rank by
// element count (how much of the page they paint); a derived (positional/contextual) rule
// inherits its base's count minus 0.5 and is kept only if its base survives.
export const MAX_CSS_RULES = 900;

export function budgetRules(stylesheet, max = MAX_CSS_RULES) {
  if (stylesheet.length <= max) return { rules: stylesheet, dropped: 0 };
  // TWO-PASS so a derived rule (positional/ancestor override, tagged with `base`) can never evict a
  // real BASE rule: rank all bases by element count and keep the top `max`; then backfill derived
  // rules (for surviving bases only) into the remaining room, ranked by their base's count. Keep
  // membership, then filter the ORIGINAL stylesheet so the tier-sorted emission order is preserved.
  const bases = stylesheet.filter((r) => !r.base);
  const derived = stylesheet.filter((r) => r.base);
  const rankedBases = [...bases].sort((a, b) => (b.count || 0) - (a.count || 0));
  const keptBaseSel = new Set(rankedBases.slice(0, max).map((r) => r.selector));
  const baseCount = new Map(bases.map((r) => [r.selector, r.count || 0]));
  const room = Math.max(0, max - keptBaseSel.size);
  const rankedDerived = derived
    .filter((r) => keptBaseSel.has(r.base))
    .sort((a, b) => (baseCount.get(b.base) || 0) - (baseCount.get(a.base) || 0));
  const keptDerived = new Set(rankedDerived.slice(0, room));
  const kept = stylesheet.filter((r) => (r.base ? keptDerived.has(r) : keptBaseSel.has(r.selector)));
  return { rules: kept, dropped: stylesheet.length - kept.length };
}

export function compileCss(stylesheet, max = MAX_CSS_RULES) {
  const { rules, dropped } = budgetRules(stylesheet, max);
  const out = [];
  for (const rule of rules) {
    const decls = [];
    for (const p of EMIT_PROPS) {
      const v = rule.styles[p];
      if (v === undefined || v === "" || v === "auto") continue;
      decls.push(`  ${kebab(p)}: ${v};`);
    }
    if (decls.length) out.push(`${rule.selector} {\n${decls.join("\n")}\n}`);
  }
  if (dropped) out.push(`/* ${dropped} low-frequency rules omitted to keep this brief one-shot-able */`);
  return out.join("\n\n");
}
