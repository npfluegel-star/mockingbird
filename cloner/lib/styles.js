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
// block per selector. ALSO detect POSITIONAL variants a single-representative stylesheet
// otherwise can't express — both self-positional (`td:last-child`) AND grandparent-
// positional (`tbody tr:last-child td` — a row whose LAST sibling differs, dropping its
// children's bottom border). Those ancestor-context rules are exactly the gap that blocked
// a clean one-shot: on a single-row (filtered) screen the last-row value becomes the only
// value, so the grader asserts it, but the modal-only stylesheet can't reproduce it.
export function recoverStylesheet(trees) {
  const bySelector = new Map(); // sel -> { tag, variants: sig->count }
  // positional buckets, keyed `${sel}@${kind}` where kind is self-last/self-first or
  // parent-last:<parentSel>/parent-first:<parentSel>. Each holds sig->count.
  const positional = new Map();

  // tag-qualified selector ("form.card" vs "div.card") so the compiled CSS can express
  // styles that differ by tag for the same class set (e.g. a form card's padding vs a
  // plain card's). pruneTree keeps the class-only selector; this is recovery-internal.
  const qsel = (node) => (node.classes && node.classes.length ? node.tag + "." + [...node.classes].sort().join(".") : node.tag);

  const bumpVariant = (map, key, tag, sig) => {
    let rec = map.get(key);
    if (!rec) {
      rec = { tag, variants: new Map() };
      map.set(key, rec);
    }
    rec.variants.set(sig, (rec.variants.get(sig) || 0) + 1);
  };

  (function collect() {
    // parentCtx describes the node's PARENT positional state: its selector + whether the
    // parent is the first/last element child of ITS parent (drives `tr:last-child td`).
    function visit(node, isFirst, isLast, parentCtx) {
      const sel = qsel(node);
      const sig = JSON.stringify(node.styles);
      bumpVariant(bySelector, sel, node.tag, sig);
      if (isFirst) bumpVariant(positional, `${sel}@self-first`, node.tag, sig);
      if (isLast) bumpVariant(positional, `${sel}@self-last`, node.tag, sig);
      if (parentCtx) {
        if (parentCtx.isFirst) bumpVariant(positional, `${sel}@parent-first:${parentCtx.sel}`, node.tag, sig);
        if (parentCtx.isLast) bumpVariant(positional, `${sel}@parent-last:${parentCtx.sel}`, node.tag, sig);
      }
      const kids = node.children || [];
      const childCtx = { sel, isFirst, isLast };
      kids.forEach((c, i) => visit(c, i === 0, i === kids.length - 1, childCtx));
    }
    for (const tree of trees) visit(tree, false, false, null);
  })();

  const mostFrequent = (variants) => {
    let best = null;
    let bc = -1;
    let total = 0;
    for (const [sig, count] of variants) {
      total += count;
      if (count > bc) {
        bc = count;
        best = sig;
      }
    }
    return { styles: JSON.parse(best), total };
  };

  const out = [];
  const baseStyles = new Map(); // sel -> modal styles, to diff positional variants against
  for (const [sel, rec] of bySelector) {
    const gen = mostFrequent(rec.variants);
    baseStyles.set(sel, gen.styles);
    out.push({ selector: sel, tag: rec.tag, count: gen.total, styles: gen.styles });
  }
  // positional variants — emit only the props that DIFFER from the base rule, as a real
  // CSS selector the clone can apply verbatim.
  for (const [key, rec] of positional) {
    const at = key.indexOf("@");
    const sel = key.slice(0, at);
    const kind = key.slice(at + 1);
    const base = baseStyles.get(sel);
    if (!base) continue;
    const variant = mostFrequent(rec.variants).styles;
    const diffs = {};
    for (const p of Object.keys(variant)) if (variant[p] !== base[p]) diffs[p] = variant[p];
    if (!Object.keys(diffs).length) continue;
    out.push({ selector: positionalCssSelector(sel, kind), tag: rec.tag, count: 0, styles: diffs, pseudo: kind });
  }
  return out.sort((a, b) => a.selector.localeCompare(b.selector));
}

// Turn an internal positional key into a real CSS selector:
//   self-last            -> `sel:last-child`
//   self-first           -> `sel:first-child`
//   parent-last:<psel>   -> `<psel>:last-child sel`   (e.g. `tr:last-child td.cell`)
//   parent-first:<psel>  -> `<psel>:first-child sel`
function positionalCssSelector(sel, kind) {
  if (kind === "self-last") return `${sel}:last-child`;
  if (kind === "self-first") return `${sel}:first-child`;
  if (kind.startsWith("parent-last:")) return `${kind.slice("parent-last:".length)}:last-child ${sel}`;
  if (kind.startsWith("parent-first:")) return `${kind.slice("parent-first:".length)}:first-child ${sel}`;
  return sel;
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
  // validation wiring: the error element's target field + the form's novalidate flag must
  // survive pruning so the skeleton shows `<div class="error" data-error="name">` and the
  // 422 render flow is reproducible (otherwise the validation probes capture-fail).
  if (node.dataError) out.dataError = node.dataError;
  if (node.ariaInvalid) out.ariaInvalid = node.ariaInvalid;
  if (node.noValidate) out.noValidate = node.noValidate;
  if (node.text) out.text = node.text;
  const kids = (node.children || []).map(pruneTree).filter(Boolean);
  if (kids.length) out.children = kids;
  return out;
}
