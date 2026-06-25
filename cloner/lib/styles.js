// Recover a stylesheet and design tokens from captured computed styles.
//
// Key idea for the pixel-faithful bar: every element carries its *resolved* computed
// style. If we group elements by their class signature and record the representative
// resolved style, we get a selector->style map that, when re-applied, reproduces the
// original pixels — without ever seeing the source CSS.

const TRANSPARENT = new Set(["rgba(0, 0, 0, 0)", "transparent", "rgb(0, 0, 0)"]);

function selectorFor(node) {
  if (node.classes && node.classes.length) return "." + [...node.classes].sort().join(".");
  return node.tag;
}

function walk(node, fn) {
  fn(node);
  for (const c of node.children || []) walk(c, fn);
}

// Group elements across all screens by selector; keep the most common resolved style
// block per selector (they should be identical for a given class signature).
export function recoverStylesheet(trees) {
  const bySelector = new Map();
  for (const tree of trees) {
    walk(tree, (node) => {
      const sel = selectorFor(node);
      const sig = JSON.stringify(node.styles);
      let rec = bySelector.get(sel);
      if (!rec) {
        rec = { selector: sel, tag: node.tag, variants: new Map() };
        bySelector.set(sel, rec);
      }
      rec.variants.set(sig, (rec.variants.get(sig) || 0) + 1);
    });
  }
  const out = [];
  for (const rec of bySelector.values()) {
    // pick the most frequently observed resolved style for this selector
    let best = null;
    let bestCount = -1;
    let total = 0;
    for (const [sig, count] of rec.variants) {
      total += count;
      if (count > bestCount) {
        bestCount = count;
        best = sig;
      }
    }
    out.push({ selector: rec.selector, tag: rec.tag, count: total, styles: JSON.parse(best) });
  }
  // stable order: structural tags first, then classes alphabetically
  return out.sort((a, b) => a.selector.localeCompare(b.selector));
}

function add(map, key, value) {
  if (value == null || value === "") return;
  map.set(value, (map.get(value) || 0) + (key || 1));
}

// Higher-level palette/typography/spacing summary, derived from the same data.
export function recoverDesignTokens(trees) {
  const colors = new Map();
  const fontSizes = new Map();
  const fontWeights = new Map();
  const fontFamilies = new Map();
  const lineHeights = new Map();
  const radii = new Map();
  const shadows = new Map();
  const spacing = new Map();

  for (const tree of trees) {
    walk(tree, (n) => {
      const s = n.styles || {};
      if (!TRANSPARENT.has(s.color)) add(colors, 1, s.color);
      if (!TRANSPARENT.has(s.backgroundColor)) add(colors, 1, s.backgroundColor);
      if (!TRANSPARENT.has(s.borderTopColor)) add(colors, 1, s.borderTopColor);
      add(fontSizes, 1, s.fontSize);
      add(fontWeights, 1, s.fontWeight);
      add(fontFamilies, 1, s.fontFamily);
      add(lineHeights, 1, s.lineHeight);
      if (s.borderRadius && s.borderRadius !== "0px") add(radii, 1, s.borderRadius);
      if (s.boxShadow && s.boxShadow !== "none") add(shadows, 1, s.boxShadow);
      for (const p of ["paddingTop", "paddingLeft", "marginTop", "gap"]) {
        const v = s[p];
        if (v && v !== "0px" && v !== "normal") add(spacing, 1, v);
      }
    });
  }

  const sortByFreq = (m) => [...m.entries()].sort((a, b) => b[1] - a[1]).map(([v, count]) => ({ value: v, count }));
  const sortSpacing = (m) =>
    [...m.keys()]
      .filter((v) => /px$/.test(v))
      .sort((a, b) => parseFloat(a) - parseFloat(b));

  return {
    colors: sortByFreq(colors),
    typography: {
      families: [...fontFamilies.keys()],
      sizes: sortSpacing(fontSizes),
      weights: [...fontWeights.keys()].sort(),
      lineHeights: [...lineHeights.keys()],
    },
    spacingScale: sortSpacing(spacing),
    radii: [...radii.keys()],
    shadows: [...shadows.keys()],
  };
}

// Prune a captured tree to a structural component tree: identity + text + selector,
// dropping the verbose per-element styles (those live in the recovered stylesheet).
export function pruneTree(node) {
  const out = {
    tag: node.tag,
    selector: selectorFor(node),
  };
  // element id matters: conformance probes drive concrete selectors (e.g. #f-status),
  // so the clone must reproduce the original's ids or the probes can't run against it.
  if (node.id) out.id = node.id;
  if (node.testid) out.testid = node.testid;
  if (node.role) out.role = node.role;
  if (node.type) out.type = node.type;
  if (node.name) out.name = node.name;
  if (node.href) out.href = node.href;
  if (node.text) out.text = node.text;
  const kids = (node.children || []).map(pruneTree).filter(Boolean);
  if (kids.length) out.children = kids;
  return out;
}
