// Three-layer conformance diff: structural, visual, behavioral/data.
// Compares a freshly-captured CLONE probe against the GOLDEN capture of the original.

import fs from "node:fs";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import { inferType, mergeTypes, normalizePath, renderType, isAppEndpoint, isDataEndpoint, isFirstParty } from "../../cloner/lib/infer.js";
import { posSuffix } from "../../cloner/lib/positions.js";

// ---- structural: compare component-tree shape (tags + class selectors + text) ----

// Detect BEM-style state-modifier families from the golden: a `base-suffix` modifier that
// sits on the SAME element as its `base` (e.g. an element with `badge` AND `badge-Active`,
// or `btn` AND `btn-primary`). The suffix is a content/state/variant label, not structure,
// so it shouldn't be counted as a different signature.
function buildStateFamilies(tree) {
  const families = new Set();
  (function w(n) {
    const set = new Set(n.classes || []);
    for (const c of set) {
      if (!c.includes("-")) continue;
      const base = c.replace(/-[^-]+$/, "");
      if (set.has(base)) families.add(base); // base + base-suffix co-occur → modifier family
    }
    for (const ch of n.children || []) w(ch);
  })(tree);
  return families;
}
function normClass(c, families) {
  if (!c.includes("-")) return c;
  const base = c.replace(/-[^-]+$/, "");
  return families.has(base) ? base + "-*" : c; // collapse the state suffix → measure structure, not content
}
function nodeSig(node, families) {
  const cls = node.classes && node.classes.length ? [...new Set(node.classes.map((c) => normClass(c, families)))] : null;
  const sel = cls ? "." + cls.sort().join(".") : node.tag;
  return `${node.tag}|${sel}`;
}
function collectSigs(node, bag, families) {
  bag.push(nodeSig(node, families));
  for (const c of node.children || []) collectSigs(c, bag, families);
  return bag;
}
function multiset(arr) {
  const m = new Map();
  for (const x of arr) m.set(x, (m.get(x) || 0) + 1);
  return m;
}

export function structuralDiff(goldenTree, cloneTree, threshold = 0.9) {
  // state-class families are defined by the ORACLE (golden); apply the same to the clone
  const families = buildStateFamilies(goldenTree);
  const g = multiset(collectSigs(goldenTree, [], families));
  const c = multiset(collectSigs(cloneTree, [], families));
  let shared = 0;
  let gTotal = 0;
  const missing = [];
  for (const [sig, gc] of g) {
    gTotal += gc;
    const cc = c.get(sig) || 0;
    shared += Math.min(gc, cc);
    if (cc < gc) missing.push({ sig, golden: gc, clone: cc });
  }
  let cTotal = 0;
  for (const cc of c.values()) cTotal += cc;
  const extra = [];
  for (const [sig, cc] of c) {
    const gc = g.get(sig) || 0;
    if (cc > gc) extra.push({ sig, golden: gc, clone: cc });
  }
  const similarity = gTotal + cTotal === 0 ? 1 : (2 * shared) / (gTotal + cTotal); // Dice
  return {
    layer: "structural",
    pass: similarity >= threshold,
    score: round(similarity),
    threshold,
    missing: missing.slice(0, 8),
    extra: extra.slice(0, 8),
  };
}

// ---- visual: pixel diff, cropped to common dimensions ----

function cropTo(png, w, h) {
  if (png.width === w && png.height === h) return png;
  const out = new PNG({ width: w, height: h });
  PNG.bitblt(png, out, 0, 0, w, h, 0, 0);
  return out;
}

export function visualDiff(goldenPath, clonePath, tolerance = 0.02) {
  if (!fs.existsSync(clonePath)) return { layer: "visual", pass: false, score: 0, error: "clone screenshot missing" };
  const g = PNG.sync.read(fs.readFileSync(goldenPath));
  const c = PNG.sync.read(fs.readFileSync(clonePath));
  const w = Math.min(g.width, c.width);
  const h = Math.min(g.height, c.height);
  const gc = cropTo(g, w, h);
  const cc = cropTo(c, w, h);
  const diff = new PNG({ width: w, height: h });
  const mismatched = pixelmatch(gc.data, cc.data, diff.data, w, h, { threshold: 0.1 });
  const ratio = mismatched / (w * h);
  const sizeMismatch = g.width !== c.width || g.height !== c.height;
  return {
    layer: "visual",
    pass: ratio <= tolerance && !sizeMismatch,
    score: round(1 - ratio),
    mismatchRatio: round(ratio),
    tolerance,
    sizeMismatch: sizeMismatch ? { golden: [g.width, g.height], clone: [c.width, c.height] } : null,
    _diffPng: diff,
  };
}

// ---- style-token: per-selector resolved computed-style diff (precise, AA-immune) ----
//
// Where the pixel layer is blunt (a small-element color change stays under a global
// threshold), this compares resolved style VALUES per selector. Reuses the same
// stylesheet recovery the spec emitter uses, so golden and clone are compared apples-to-
// apples on the values that actually drive appearance.

const EXACT_PROPS = [
  "color",
  "backgroundColor",
  "borderTopColor",
  "borderBottomColor",
  // grade border WIDTH + STYLE, not just color, so a positional border removal
  // (`tr:last-child td { border-bottom: none }`) is caught, not silently invisible.
  "borderBottomWidth",
  "borderBottomStyle",
  "borderRadius",
  "boxShadow",
  "fontWeight",
  "fontFamily",
  "textAlign",
  "textTransform",
  "textDecorationLine",
];
const TOLERANCE_PROPS = ["fontSize", "lineHeight", "letterSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "marginTop", "gap"];

function parseLenPx(v) {
  const m = /^(-?[\d.]+)px$/.exec(String(v));
  return m ? parseFloat(m[1]) : NaN;
}
function valEq(want, got, tol) {
  if (want === got) return true;
  if (tol > 0) {
    const a = parseLenPx(want);
    const b = parseLenPx(got);
    if (!Number.isNaN(a) && !Number.isNaN(b)) return Math.abs(a - b) <= tol;
  }
  return false;
}

// Form controls inherit browser UA-default styling for these properties (the app never
// authored them); they vary by platform/UA and aren't a faithful-clone signal. The
// pixel layer still covers gross font/layout differences. Exclude them for form tags so
// the style-token layer grades authored design tokens, not UA noise.
const FORM_TAGS = new Set(["input", "select", "option", "textarea", "button"]);
const UA_NOISE_PROPS = new Set(["fontFamily", "lineHeight", "letterSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft"]);

// SVG-namespace elements (icons/shapes) inherit typography + box props from context but
// render no text and aren't laid out by the box model — those values are noise. `color` IS
// kept: SVG fills via `currentColor`, so it's a real faithfulness signal.
const SVG_TAGS = new Set([
  "svg", "use", "path", "g", "defs", "symbol", "circle", "rect", "line", "polyline", "polygon",
  "ellipse", "clippath", "lineargradient", "radialgradient", "stop", "mask", "pattern", "marker",
  "text", "textpath", "tspan", "title", "desc", "filter",
]);
const SVG_NOISE_PROPS = new Set([
  "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "textAlign", "textTransform",
  "textDecorationLine", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "marginTop", "gap",
  "borderBottomWidth", "borderBottomStyle", "borderTopColor", "borderBottomColor", "borderRadius", "boxShadow",
]);

// A POSITIONAL suffix so the same element in a different sibling/ancestor position lands
// in its own bucket — `.cell` vs `.cell@pl` (parent is last child). Without this, a
// positional value (last-row border removal) makes the selector multi-valued and gets
// skipped on multi-row screens; bucketing keeps each context single-valued and graded,
// and golden/clone bucket identically so they compare apples-to-apples.
// selector(+position) -> prop -> Set(distinct resolved values seen across the tree)
function collectValueSets(tree) {
  const map = new Map();
  (function walk(node, isFirst, isLast, parentIsFirst, parentIsLast) {
    const base = node.classes && node.classes.length ? "." + [...node.classes].sort().join(".") : node.tag;
    const sel = base + posSuffix(isFirst, isLast, parentIsFirst, parentIsLast);
    let pm = map.get(sel);
    if (!pm) {
      pm = new Map();
      map.set(sel, pm);
    }
    const s = node.styles || {};
    const isForm = FORM_TAGS.has(node.tag);
    const isSvg = SVG_TAGS.has(node.tag);
    for (const p of [...EXACT_PROPS, ...TOLERANCE_PROPS]) {
      if (s[p] === undefined) continue;
      if (isForm && UA_NOISE_PROPS.has(p)) continue; // UA-default-dominated; not authored
      if (isSvg && SVG_NOISE_PROPS.has(p)) continue; // SVG shapes: typography/box props are noise (keep color)
      let set = pm.get(p);
      if (!set) {
        set = new Set();
        pm.set(p, set);
      }
      set.add(s[p]);
    }
    const kids = node.children || [];
    kids.forEach((c, i) => walk(c, i === 0, i === kids.length - 1, isFirst, isLast));
  })(tree, false, false, false, false);
  return map;
}

export function styleTokenDiff(goldenTree, cloneTree, opts = {}) {
  const tol = opts.lengthTolerancePx ?? 1;
  const golden = collectValueSets(goldenTree);
  const clone = collectValueSets(cloneTree);

  const mismatches = [];
  const missingSelectors = [];
  let compared = 0;

  for (const [sel, gprops] of golden) {
    const cprops = clone.get(sel);
    if (!cprops) {
      missingSelectors.push(sel); // presence is the structural layer's job
      continue;
    }
    for (const [p, gset] of gprops) {
      // only assert properties that are STABLE (single-valued) in the golden for this
      // selector — skips context-dependent fallbacks (e.g. :last-child border removal)
      if (gset.size !== 1) continue;
      const want = [...gset][0];
      const cset = cprops.get(p);
      if (!cset || cset.size === 0) continue; // clone never styles this prop here
      compared++;
      const isLen = TOLERANCE_PROPS.includes(p);
      const ok = [...cset].every((v) => valEq(want, v, isLen ? tol : 0));
      if (!ok) mismatches.push({ selector: sel, prop: p, golden: want, clone: [...cset].join(" | ") });
    }
  }
  // per-property histogram + flat-vs-context split so the true style tail is MEASURABLE (the
  // example list below is truncated; these counts are not). "context" = the clone bucket holds
  // multiple values (X | Y) where golden is single — the flat-model residual; "flat" = the clone
  // emitted one wrong value (an in-principle fixable recovery miss).
  const byProp = {};
  let flat = 0, context = 0;
  for (const m of mismatches) {
    byProp[m.prop] = (byProp[m.prop] || 0) + 1;
    if (String(m.clone).includes(" | ")) context++; else flat++;
  }
  return {
    layer: "style-token",
    pass: mismatches.length === 0,
    score: round(compared ? 1 - mismatches.length / compared : 1),
    comparedProps: compared,
    mismatchCount: mismatches.length,
    byProp,
    split: { flat, context },
    mismatches: mismatches.slice(0, 200),
    missingSelectors: missingSelectors.slice(0, 40),
  };
}

// ---- region-aware visual: per-component pixel diff to LOCALIZE layout breaks ----
//
// The global pixel ratio misses a small component that's grossly wrong (a missing/shifted
// button is a tiny fraction of the page). Using the bounding-box rects already in
// tree.json, diff each sizable component region on its own and fail if any single region
// is egregiously off — and report WHICH region.

function cropRegion(png, x, y, w, h) {
  const out = new PNG({ width: w, height: h });
  PNG.bitblt(png, out, x, y, w, h, 0, 0);
  return out;
}

export function regionVisualDiff(goldenTree, goldenPath, clonePath, opts = {}) {
  const threshold = opts.regionThreshold ?? 0.5; // 50% of a region's pixels = a real break, not AA
  const minArea = opts.minArea ?? 600;
  if (!fs.existsSync(clonePath)) return { layer: "region-visual", pass: false, score: 0, error: "clone screenshot missing" };
  const g = PNG.sync.read(fs.readFileSync(goldenPath));
  const c = PNG.sync.read(fs.readFileSync(clonePath));
  const W = Math.min(g.width, c.width);
  const H = Math.min(g.height, c.height);

  const regions = [];
  const seenRects = new Set();
  (function walk(n) {
    const r = n.rect;
    if (r && r.w >= 20 && r.h >= 12 && r.w * r.h >= minArea && n.classes && n.classes.length) {
      const x = Math.max(0, r.x);
      const y = Math.max(0, r.y);
      const w = Math.min(r.w, W - x);
      const h = Math.min(r.h, H - y);
      if (w >= 8 && h >= 8) {
        const key = `${x},${y},${w},${h}`;
        if (!seenRects.has(key)) {
          seenRects.add(key);
          regions.push({ selector: "." + [...n.classes].sort().join("."), x, y, w, h, area: w * h });
        }
      }
    }
    for (const ch of n.children || []) walk(ch);
  })(goldenTree);
  regions.sort((a, b) => b.area - a.area);

  const scored = [];
  for (const reg of regions.slice(0, 60)) {
    const gc = cropRegion(g, reg.x, reg.y, reg.w, reg.h);
    const cc = cropRegion(c, reg.x, reg.y, reg.w, reg.h);
    const diff = new PNG({ width: reg.w, height: reg.h });
    const mism = pixelmatch(gc.data, cc.data, diff.data, reg.w, reg.h, { threshold: 0.1 });
    scored.push({ selector: reg.selector, rect: [reg.x, reg.y, reg.w, reg.h], ratio: round(mism / (reg.w * reg.h)) });
  }
  scored.sort((a, b) => b.ratio - a.ratio);
  const failing = scored.filter((s) => s.ratio > threshold);
  return {
    layer: "region-visual",
    pass: failing.length === 0,
    score: round(scored.length ? 1 - scored[0].ratio : 1),
    threshold,
    regionsChecked: scored.length,
    worstRegions: scored.slice(0, 6),
  };
}

// ---- behavioral / data: same calls, same status, compatible response shapes ----

function shapeOf(entries, primaryHost) {
  // key: METHOD normalizedPath -> { statuses:Set, responseShape per status }
  const m = new Map();
  for (const e of entries) {
    // first-party only: a localhost clone reproduces the site's OWN calls, never cross-origin
    // third-party infra (consent CMPs, embeds, CDN blobs, ad/analytics) — those must not sink behav
    if (!isFirstParty(e.host, primaryHost)) continue;
    if (!isAppEndpoint(e.url, e.host) || !isDataEndpoint(e)) continue; // ignore assets/i18n/analytics a clone never fires
    const { path } = normalizePath(e.url);
    const key = `${e.method} ${path}`;
    let rec = m.get(key);
    if (!rec) {
      rec = { key, statuses: new Map() };
      m.set(key, rec);
    }
    const sc = String(e.status);
    const t = e.responseBody != null ? inferType(e.responseBody) : "<<empty>>";
    rec.statuses.set(sc, rec.statuses.has(sc) ? mergeTypes(rec.statuses.get(sc), t) : t);
  }
  return m;
}

export function behavioralDiff(goldenNet, cloneNet, primaryHost) {
  // Only the GOLDEN is first-party-filtered (it defines the expected contract): drop the original's
  // cross-origin third-party calls. The CLONE is captured against localhost, so all its calls are
  // same-origin by construction — first-party-filtering them would wrongly drop its own traffic.
  const g = shapeOf(goldenNet, primaryHost);
  const c = shapeOf(cloneNet, null);
  const failures = [];
  for (const [key, grec] of g) {
    const crec = c.get(key);
    if (!crec) {
      failures.push({ call: key, issue: "clone never made this API call" });
      continue;
    }
    for (const [sc, gshape] of grec.statuses) {
      if (!crec.statuses.has(sc)) {
        failures.push({ call: key, issue: `expected status ${sc} not returned (clone: ${[...crec.statuses.keys()].join(",")})` });
        continue;
      }
      const cshape = crec.statuses.get(sc);
      const gs = renderType(gshape);
      const cs = renderType(cshape);
      if (gs !== cs) failures.push({ call: key, status: sc, issue: "response shape differs", golden: gs, clone: cs });
    }
  }
  return { layer: "behavioral", pass: failures.length === 0, score: round(1 - failures.length / Math.max(1, g.size)), failures: failures.slice(0, 10) };
}

function round(n) {
  return Math.round(n * 1000) / 1000;
}
