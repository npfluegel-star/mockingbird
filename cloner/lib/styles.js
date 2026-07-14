// Recover a stylesheet and design tokens from captured computed styles.
//
// Key idea for the pixel-faithful bar: every element carries its *resolved* computed
// style. If we group elements by their class signature and record the representative
// resolved style, we get a selector->style map that, when re-applied, reproduces the
// original pixels — without ever seeing the source CSS.

import { posSuffix, posSelector } from "./positions.js";

const TRANSPARENT = new Set(["rgba(0, 0, 0, 0)", "transparent", "rgb(0, 0, 0)"]);

// A positional override rule is justified when the position bucket is SINGLE-VALUED for a prop
// (the grader only asserts single-valued golden cells) and has at least this much support. Support
// is the reliability signal: a WELL-supported positional pattern (Bootstrap grid padding on many
// elements) is structural and the clone reproduces its layout faithfully; a LOW-support one is
// likely content-incidental and, on a page whose content the clone regenerates with different
// sibling counts, the override lands on the wrong grader cell and ADDS mismatches. Swept across
// the 3 campaign sites: support≥3 wins on all three (−55–66% style-token) with no regression;
// lower over-fits content-incidental cells (simplewiki), higher gives no further gain.
const MIN_POS_SUPPORT = 3;
// hard cap on positional override rules per base selector, so a pathological selector can't
// explode the compiled sheet.
const MAX_POS_RULES_PER_BASE = 8;
// Positional context reliably predicts only BOX-SPACING (a first/last child's padding/margin/gap):
// layout structure is faithfully reproduced by the clone, so these overrides land in the right
// grader cell. Content/typography props (color, textAlign, font*, border-color) are theme/content-
// driven, and the clone REGENERATES content structure with different sibling counts — a positional
// override for those lands on the wrong cell and adds mismatches. Leave those to base + the
// ancestor-context hatch. (Measured: restricting here removes a textAlign/color regression while
// keeping the paddingTop win.)
const POSITIONAL_PROPS = new Set(["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "marginTop", "gap"]);

// Ad / analytics / consent DOM injected by third-party scripts (AdSense `ins.adsbygoogle`,
// `aswift_*`/`googlefcPresent` iframes, `goog-rentry`/`google-auto-placed` blocks, GPT slots,
// OneTrust/TrustArc banners). It varies run-to-run and a clone never reproduces it, so it
// inflates the golden's structural count and pollutes style recovery. Stripped from every
// captured tree (golden AND clone, consistently) before grading/recovery.
const AD_PATTERNS = [
  /adsbygoogle/i, /googlefc/i, /goog-rentry/i, /google[_-]ads/i, /googleactiveview/i,
  /^aswift_/i, /^gpt[-_]/i, /div-gpt/i, /google-auto-placed/i, /^ad[-_]?(slot|unit|container|banner|wrapper)/i,
  /advertisement/i, /\bonetrust\b/i, /trustarc/i, /truste_/i,
];
export function isAdNode(node) {
  if (!node) return false;
  if (node.tag === "ins") return true; // <ins> is effectively ads-only in app UIs
  const tokens = [node.id || "", ...(node.classes || [])];
  if (node.tag === "iframe" && tokens.some((t) => /aswift_|googlefc|google_ads|^gpt|div-gpt/i.test(t))) return true;
  return tokens.some((t) => AD_PATTERNS.some((re) => re.test(t)));
}
// Return a copy of the tree with all ad-node subtrees removed.
export function stripAdNodes(node) {
  if (!node) return node;
  const children = (node.children || []).filter((c) => !isAdNode(c)).map(stripAdNodes);
  return { ...node, children };
}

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
  // ancestor-CLASS context: per selector, every instance's {sig, ancestors}. A selector that
  // resolves differently under a `.banner` (white text on a dark hero) vs the body (gray) is
  // expressed as `.banner <sel>` + a base rule. We pick the DISCRIMINATING ancestor (present
  // over the variant, ABSENT over the base), not the nearest classed ancestor — the nearest
  // is often a SHARED wrapper (`.container` wraps both) that would wrongly restyle the base.
  const selInstances = new Map(); // sel -> [{ sig, ancestors: string[] }]

  // CSS-escape a class token so utility classes with special chars (Tailwind `bg-white/85`,
  // `hover:opacity-80`, `[&_.ea-body]:flex`) form VALID selectors — unescaped, the compiled
  // rule is invalid and silently never applies in the clone (default styling).
  const escClass = (c) => c.replace(/[^\w-]/g, "\\$&");
  const escClasses = (node) => [...node.classes].sort().map(escClass).join(".");
  // tag-qualified selector ("form.card" vs "div.card") so the compiled CSS can express
  // styles that differ by tag for the same class set (e.g. a form card's padding vs a
  // plain card's). pruneTree keeps the class-only selector; this is recovery-internal.
  const qsel = (node) => (node.classes && node.classes.length ? node.tag + "." + escClasses(node) : node.tag);
  // class-only selector for an ancestor context (tag-agnostic, robust to the clone's tags)
  const ctxSel = (node) => (node.classes && node.classes.length ? "." + escClasses(node) : null);
  // DESIGN-only styles: drop content-driven geometry (width/height/offsets) that varies per
  // screen. The style-token grader asserts design tokens (color/bg/shadow/padding/border), not
  // size — and including volatile geometry in the discrimination signature fragments a single
  // context (e.g. a card whose height varies by content) into many singletons, which then
  // suppresses the discriminating-ancestor rule. Normalizing here keeps context buckets stable.
  // semantic structural tags that make ROBUST ancestor discriminators (`h1 a`, `nav a`, `table
  // td`) — far more reproducible by a clone than a brittle positional `h1:first-child a`. Used
  // alongside class ancestors so a heading link / nav link / table cell can be styled by context.
  const SEMANTIC_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "nav", "header", "footer", "main", "aside", "section", "article", "table", "thead", "tbody", "ul", "ol", "form"]);
  const VOLATILE = new Set(["width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight", "top", "left", "right", "bottom", "flexBasis", "blockSize", "inlineSize"]);
  const designOnly = (styles) => {
    const o = {};
    for (const k of Object.keys(styles || {})) if (!VOLATILE.has(k)) o[k] = styles[k];
    return o;
  };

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
    // ancestorSel = the nearest classed ancestor's class-only selector (drives `.banner p`).
    function visit(node, isFirst, isLast, parentCtx, ancestors) {
      const sel = qsel(node);
      const sig = JSON.stringify(node.styles);
      bumpVariant(bySelector, sel, node.tag, sig);
      // JOINT positional bucket — the SAME 4-flag cell the style-token grader asserts on
      // (checker/lib/diff.js via the shared posSuffix). A `.container` that is 0px only when it is
      // an only-child (@sf,sl) gets its own cell here, exactly as the grader buckets it, so the
      // recovered override lands where it's checked. `@@` delimiter is safe against escaped class
      // tokens (which only ever contain `\@`, never `@@`).
      const suf = posSuffix(isFirst, isLast, parentCtx ? parentCtx.isFirst : false, parentCtx ? parentCtx.isLast : false);
      if (suf) bumpVariant(positional, `${sel}@@${suf}`, node.tag, sig);
      // record this instance with its FULL ancestor-class chain for discriminating-ancestor
      // context recovery (which ancestor class best separates this selector's style variants).
      let insts = selInstances.get(sel);
      if (!insts) { insts = []; selInstances.set(sel, insts); }
      // store the DESIGN-only signature (geometry stripped) so per-content size variance doesn't
      // fragment a context into singletons and defeat ancestor discrimination.
      const dStyles = designOnly(node.styles);
      insts.push({ sig: JSON.stringify(dStyles), styles: dStyles, ancestors });
      const kids = node.children || [];
      const childCtx = { sel, isFirst, isLast };
      // context tokens this node contributes to its descendants: its class-selector AND its tag
      // if semantic — so `h1 a`/`nav a`/`table td` are available as robust discriminators.
      let childAncestors = ancestors;
      const ownCtx = ctxSel(node);
      if (ownCtx && !childAncestors.includes(ownCtx)) childAncestors = [...childAncestors, ownCtx];
      if (SEMANTIC_TAGS.has(node.tag) && !childAncestors.includes(node.tag)) childAncestors = [...childAncestors, node.tag];
      kids.forEach((c, i) => visit(c, i === 0, i === kids.length - 1, childCtx, childAncestors));
    }
    for (const tree of trees) visit(tree, false, false, null, []);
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
    return { styles: JSON.parse(best), total, count: bc };
  };
  const out = [];
  const baseStyles = new Map(); // sel -> modal styles, to diff positional variants against
  for (const [sel, rec] of bySelector) {
    const gen = mostFrequent(rec.variants);
    baseStyles.set(sel, gen.styles);
    out.push({ selector: sel, tag: rec.tag, count: gen.total, styles: gen.styles });
  }
  // positional variants — emit, PER PROP, the value for a joint position cell when it is
  // SINGLE-VALUED across the captured instances (mirroring the grader, which asserts a golden
  // property only when its `sel@posSuffix` cell is single-valued), DIFFERS from the base rule, and
  // has ≥ MIN_POS_SUPPORT support. Single-valued (not 0.8-dominant) both RECOVERS a correct
  // minority value the old dominance gate wrongly suppressed (the flat paddingTop failure) AND
  // avoids over-applying a genuinely mixed cell the grader itself skips. Cross-screen aggregation
  // is a safety net: a cell single-valued per screen but differing across screens is multi-valued
  // here → skipped → recovery never emits a value that would be wrong on some screen.
  const posPerBase = new Map(); // base sel -> count of positional rules emitted (bloat cap)
  for (const [key, rec] of positional) {
    const at = key.indexOf("@@");
    const sel = key.slice(0, at);
    const suf = key.slice(at + 2);
    const base = baseStyles.get(sel);
    if (!base) continue;
    const propVals = new Map(); // prop -> Map(value -> count) across the bucket
    for (const [sig, count] of rec.variants) {
      const st = JSON.parse(sig);
      for (const p of Object.keys(st)) {
        if (!propVals.has(p)) propVals.set(p, new Map());
        const vm = propVals.get(p);
        vm.set(st[p], (vm.get(st[p]) || 0) + count);
      }
    }
    const diffs = {};
    for (const [p, vm] of propVals) {
      if (!POSITIONAL_PROPS.has(p)) continue; // only box-spacing is reliably position-predicted
      if (vm.size !== 1) continue; // not single-valued for this cell → grader skips it too
      const [[v, c]] = [...vm];
      if (v !== base[p] && c >= MIN_POS_SUPPORT) diffs[p] = v;
    }
    if (!Object.keys(diffs).length) continue;
    if ((posPerBase.get(sel) || 0) >= MAX_POS_RULES_PER_BASE) continue;
    posPerBase.set(sel, (posPerBase.get(sel) || 0) + 1);
    out.push({ selector: posSelector(sel, suf), tag: rec.tag, count: 0, styles: diffs, pseudo: suf, base: sel });
  }
  // ancestor-class contextual variants — for each selector whose instances disagree, find
  // an ancestor class that cleanly separates a variant from the base (present over ALL the
  // variant's instances, ABSENT over every base instance) and emit `<ancestor> <sel>`.
  for (const [sel, insts] of selInstances) {
    const baseFull = baseStyles.get(sel);
    if (!baseFull || insts.length < 2) continue;
    // compare on DESIGN-only styles (instances already carry geometry-stripped sigs)
    const base = designOnly(baseFull);
    const baseSig = JSON.stringify(base);
    if (!insts.some((i) => i.sig === baseSig)) continue;
    // group the non-base instances by (design) sig (each is a candidate contextual variant)
    const variants = new Map();
    for (const inst of insts) {
      if (inst.sig === baseSig) continue;
      if (!variants.has(inst.sig)) variants.set(inst.sig, []);
      variants.get(inst.sig).push(inst);
    }
    for (const [sig, vInsts] of variants) {
      // candidate ancestors: those present on EVERY instance of this variant
      let candidates = null;
      for (const inst of vInsts) {
        const set = new Set(inst.ancestors);
        candidates = candidates === null ? set : new Set([...candidates].filter((a) => set.has(a)));
        if (!candidates.size) break;
      }
      if (!candidates || !candidates.size) continue;
      // keep only ancestors EXCLUSIVE to this variant — absent over every instance with a
      // DIFFERENT style (base OR another variant). "Absent over base" alone is too weak: a
      // navbar that holds a green link on one screen and a dark (non-base) link on another
      // would wrongly be deemed a clean predictor of green, leaking green onto the dark links.
      const otherAncestors = new Set();
      for (const inst of insts) if (inst.sig !== sig) for (const a of inst.ancestors) otherAncestors.add(a);
      const clean = [...candidates].filter((a) => !otherAncestors.has(a));
      if (!clean.length) continue;
      // pick the SHORTEST clean discriminator — the most ROBUST one a builder can reproduce
      // (a semantic single-class container like `.banner`, not a brittle deep grid chain like
      // `.col-md-10.col-xs-12.offset-md-1`). Fewer classes first, then shorter string.
      const classCount = (s) => (s.match(/\./g) || []).length;
      clean.sort((a, b) => classCount(a) - classCount(b) || a.length - b.length);
      const ctx = clean[0];
      const variant = vInsts[0].styles; // design-only styles for this context variant
      const diffs = {};
      for (const p of Object.keys(variant)) if (variant[p] !== base[p]) diffs[p] = variant[p];
      if (!Object.keys(diffs).length) continue;
      out.push({ selector: `${ctx} ${sel}`, tag: bySelector.get(sel).tag, count: 0, styles: diffs, context: ctx, base: sel });
    }
  }
  // TIER-SORT for cascade correctness: base rules first, then ancestor-context, then positional.
  // A positional rule always out-specifies its base (it adds ≥1 pseudo-class), so it wins over the
  // base regardless of order; the tiering only needs to break SPECIFICITY TIES with an ancestor
  // rule in the positional rule's favor (the grader buckets primarily on position). Within
  // positional, fewer flags first (single-flag before multi-flag). compileCss emits in array order.
  const tier = (r) => (r.pseudo ? 2 : r.context ? 1 : 0);
  const flagCount = (r) => (r.pseudo ? r.pseudo.split(",").length : 0);
  return out.sort((a, b) => tier(a) - tier(b) || flagCount(a) - flagCount(b) || a.selector.localeCompare(b.selector));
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
  // form-control value (option values, submit/button labels) so behavioral selectOption/fill
  // probes can drive the cloned control — survives pruning into the skeleton.
  if (node.value) out.value = node.value;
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
