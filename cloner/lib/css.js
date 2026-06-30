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
  const baseCount = new Map();
  for (const r of stylesheet) if (!r.base) baseCount.set(r.selector, r.count || 0);
  const score = (r) => (r.base ? (baseCount.get(r.base) || 0) - 0.5 : r.count || 0);
  if (stylesheet.length <= max) return { rules: stylesheet, dropped: 0 };
  const ranked = [...stylesheet].sort((a, b) => score(b) - score(a));
  const keptBase = new Set();
  for (const r of ranked.slice(0, max)) if (!r.base) keptBase.add(r.selector);
  const kept = ranked.slice(0, max).filter((r) => !r.base || keptBase.has(r.base));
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
