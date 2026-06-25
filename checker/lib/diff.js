// Three-layer conformance diff: structural, visual, behavioral/data.
// Compares a freshly-captured CLONE probe against the GOLDEN capture of the original.

import fs from "node:fs";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import { inferType, mergeTypes, normalizePath, renderType } from "../../cloner/lib/infer.js";

// ---- structural: compare component-tree shape (tags + class selectors + text) ----

function nodeSig(node) {
  const sel = node.classes && node.classes.length ? "." + [...node.classes].sort().join(".") : node.tag;
  return `${node.tag}|${sel}`;
}
function collectSigs(node, bag) {
  bag.push(nodeSig(node));
  for (const c of node.children || []) collectSigs(c, bag);
  return bag;
}
function multiset(arr) {
  const m = new Map();
  for (const x of arr) m.set(x, (m.get(x) || 0) + 1);
  return m;
}

export function structuralDiff(goldenTree, cloneTree, threshold = 0.9) {
  const g = multiset(collectSigs(goldenTree, []));
  const c = multiset(collectSigs(cloneTree, []));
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

// ---- behavioral / data: same calls, same status, compatible response shapes ----

function shapeOf(entries) {
  // key: METHOD normalizedPath -> { statuses:Set, responseShape per status }
  const m = new Map();
  for (const e of entries) {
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

export function behavioralDiff(goldenNet, cloneNet) {
  const g = shapeOf(goldenNet);
  const c = shapeOf(cloneNet);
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
