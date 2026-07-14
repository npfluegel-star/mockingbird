// FORMULA fitting (#3) — symbolic regression by example over a small grammar, fitting a field's stored
// value to the OTHER numeric response fields (so CHAINED computeds like tax=f(subtotal) work). Recovers
// hidden CONSTANTS (rates/discounts) with rational snapping, ROUNDING wrappers, and PIECEWISE/tiered
// rules. A structured spec (not a string) so the learned model can evaluate it exactly.
import { TRANSFORMS } from "../transforms.js";
const EPS = 1e-6;
const round = (x, n) => { const p = 10 ** n; return Math.round(x * p) / p; };
// string transforms of ANOTHER field (slug=slugify(name), a reversed field, casing)
const STR_T = { lower: (s) => s.toLowerCase(), upper: (s) => s.toUpperCase(), trim: (s) => s.trim(), slugify: TRANSFORMS.slugify, reverse: (s) => s.split("").reverse().join("") };
const eqn = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 1e-4;
const N = (v) => Number(v);

export function evalSpec(spec, inp) {
  if (!spec) return NaN;
  switch (spec.t) {
    case "const": return spec.v;
    case "field": return N(inp[spec.name]);
    case "prod": return N(inp[spec.a]) * N(inp[spec.b]);
    case "sum": return N(inp[spec.a]) + N(inp[spec.b]);
    case "diff": return N(inp[spec.a]) - N(inp[spec.b]);
    case "scale": return spec.k * N(inp[spec.a]);
    case "rate": return spec.k * N(inp[spec.a]) * N(inp[spec.b]);
    case "affine": return spec.k * N(inp[spec.a]) + spec.c;
    case "round": return round(evalSpec(spec.inner, inp), spec.n);
    case "piece": { for (const c of spec.cases) if (N(inp[spec.on]) <= c.lt) return evalSpec(c.spec, inp); return evalSpec(spec.else, inp); }
    case "strT": return inp[spec.a] == null ? null : STR_T[spec.fn](String(inp[spec.a]));      // slug = slugify(name)
    case "concat": return String(inp[spec.a] ?? "") + spec.sep + String(inp[spec.b] ?? "");    // fullName = first+" "+last
    case "words": return String(inp[spec.a] ?? "").split(/\s+/).filter(Boolean).length;        // wordcount = words(body)
    case "strlen": return String(inp[spec.a] ?? "").length;                                     // len = length(field)
    case "arraysum": return (Array.isArray(inp[spec.a]) ? inp[spec.a] : []).reduce((s, x) => s + Number(x), 0); // total = sum(items)
    case "arraylen": return Array.isArray(inp[spec.a]) ? inp[spec.a].length : 0;                 // count = length(items)
    case "enumCase": { const c = spec.cases[String(inp[spec.on])]; return c ? evalSpec(c, inp) : (spec.else ? evalSpec(spec.else, inp) : NaN); } // fee = method==express?15:5
    default: return NaN;
  }
}

export function formulaStr(spec) {
  if (!spec) return "?";
  switch (spec.t) {
    case "const": return String(spec.v);
    case "field": return spec.name;
    case "prod": return `${spec.a}*${spec.b}`;
    case "sum": return `${spec.a}+${spec.b}`;
    case "diff": return `${spec.a}-${spec.b}`;
    case "scale": return spec.k === 1 ? spec.a : `${spec.k}*${spec.a}`;
    case "rate": return spec.k === 1 ? `${spec.a}*${spec.b}` : `${spec.k}*${spec.a}*${spec.b}`;
    case "affine": return `${spec.k}*${spec.a}+${spec.c}`;
    case "round": return `round(${formulaStr(spec.inner)},${spec.n})`;
    case "piece": return `${spec.on}<=${spec.cases[0].lt} ? ${formulaStr(spec.cases[0].spec)} : ${formulaStr(spec.else)}`;
    case "strT": return `${spec.fn}(${spec.a})`;
    case "concat": return `${spec.a}+${JSON.stringify(spec.sep)}+${spec.b}`;
    case "words": return `wordcount(${spec.a})`;
    case "strlen": return `length(${spec.a})`;
    case "arraysum": return `sum(${spec.a})`;
    case "arraylen": return `count(${spec.a})`;
    case "enumCase": return `${spec.on}∈{${Object.entries(spec.cases).map(([k, s]) => `${k}:${formulaStr(s)}`).join(",")}}`;
    default: return "?";
  }
}

const fits = (rows, spec) => rows.every((r) => eqn(r.y, evalSpec(spec, r.x)));
const snap = (k) => { const r = Math.round(k * 1e6) / 1e6; return Math.abs(r - Math.round(r)) < EPS ? Math.round(r) : r; }; // rational snap
// the "nicest" (fewest-decimals) value in [lo,hi] — recovers a clean rate like 0.0825 from a range
function niceInRange(lo, hi) { if (lo > hi + 1e-12) return null; for (let d = 0; d <= 6; d++) { const p = 10 ** d, c = Math.ceil(lo * p - 1e-9) / p; if (c <= hi + 1e-12) return Math.round(c * p) / p; } return null; }
// recover the constant k for y ≈ round(k·base, n) by INTERSECTING each observation's k-interval.
// n=null → exact (no rounding): the interval collapses to a point. Returns null if infeasible.
function recoverK(rows, baseOf, n) {
  let lo = -Infinity, hi = Infinity; const half = n == null ? 0 : 0.5 / 10 ** n;
  for (const r of rows) { const base = baseOf(r); if (Math.abs(base) < EPS) continue; const a = (r.y - half) / base, b = (r.y + half) / base; const l = base > 0 ? a : b, h = base > 0 ? b : a; lo = Math.max(lo, l); hi = Math.min(hi, h); }
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi + 1e-12) return null;
  return n == null ? snap((lo + hi) / 2) : niceInRange(lo, hi);
}
const tryScaled = (rows, kind, base, a, b) => { // exact then round-wrapped scale/rate
  for (const n of [null, 2, 0]) {
    const k = recoverK(rows, base, n); if (k == null || k === 0) continue;
    const inner = kind === "scale" ? { t: "scale", k, a } : { t: "rate", k, a, b };
    const spec = n == null ? inner : { t: "round", inner, n };
    if ((n != null || k !== 1) && fits(rows, spec)) return spec;
  }
  return null;
};

// rows: [{ y, x: { name: value } }]  — value are the OTHER numeric response fields. `depth` bounds
// nested piecewise (each tier of a multi-tier rule recurses through fitFormula).
export function fitFormula(rows, depth = 0) {
  if (rows.length < 2) return null;
  if (rows.every((r) => eqn(r.y, rows[0].y))) return { t: "const", v: rows[0].y }; // a tier can be a bare constant (≥2 rows)
  if (rows.length < 3) return null;
  const names = Object.keys(rows[0].x);
  // 1. structural (k=1)
  for (let i = 0; i < names.length; i++) for (let j = 0; j < names.length; j++) {
    if (i === j) continue; const a = names[i], b = names[j];
    if (i < j && fits(rows, { t: "prod", a, b })) return { t: "prod", a, b };
    if (i < j && fits(rows, { t: "sum", a, b })) return { t: "sum", a, b };
    if (fits(rows, { t: "diff", a, b })) return { t: "diff", a, b };
  }
  // 2. scale k*a — exact/rounded, with the constant recovered by interval intersection (rate/discount)
  for (const a of names) { const s = tryScaled(rows, "scale", (r) => r.x[a], a); if (s) return s; }
  // 3. rate k*a*b — a hidden rate over two inputs
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) { const a = names[i], b = names[j], s = tryScaled(rows, "rate", (r) => r.x[a] * r.x[b], a, b); if (s) return s; }
  // 4. affine k*a + c (solve exactly from two spread rows, verify)
  for (const a of names) {
    const p = rows.filter((r) => Number.isFinite(r.x[a]));
    if (p.length < 2) continue; const [r1, r2] = [p[0], p[p.length - 1]];
    if (Math.abs(r1.x[a] - r2.x[a]) < EPS) continue;
    const k = snap((r1.y - r2.y) / (r1.x[a] - r2.x[a])), c = snap(r1.y - k * r1.x[a]);
    if (k !== 0 && c !== 0 && fits(rows, { t: "affine", a, k, c })) return { t: "affine", a, k, c };
  }
  // 5. piecewise / tiered — split on a field threshold, fit each side RECURSIVELY (so N-tier rules fit)
  return fitPiecewise(rows, names, depth);
}

function fitPiecewise(rows, names, depth = 0) {
  if (depth >= 3) return null; // bound tier depth
  for (const on of names) {
    const vals = [...new Set(rows.map((r) => r.x[on]))].filter(Number.isFinite).sort((a, b) => a - b);
    for (const t of vals.slice(0, -1)) {
      const lo = rows.filter((r) => r.x[on] <= t), hi = rows.filter((r) => r.x[on] > t);
      if (lo.length < 2 || hi.length < 2) continue;
      const loF = fitFormula(lo, depth + 1), hiF = fitFormula(hi, depth + 1); // each side may itself be a piecewise
      if (loF && hiF && !(loF.t === "const" && hiF.t === "const" && loF.v === hiF.v)) return { t: "piece", on, cases: [{ lt: t, spec: loF }], else: hiF };
    }
  }
  return null;
}

// dependency order for evaluating chained computeds (field names a spec references)
export function specDeps(spec) {
  if (!spec) return [];
  if (spec.t === "field") return [spec.name];
  if (["prod", "sum", "diff"].includes(spec.t)) return [spec.a, spec.b];
  if (spec.t === "scale") return [spec.a];
  if (spec.t === "rate") return [spec.a, spec.b];
  if (spec.t === "affine") return [spec.a];
  if (spec.t === "round") return specDeps(spec.inner);
  if (spec.t === "piece") return [spec.on, ...specDeps(spec.cases[0].spec), ...specDeps(spec.else)];
  if (spec.t === "strT") return [spec.a];
  if (spec.t === "concat") return [spec.a, spec.b];
  if (spec.t === "words" || spec.t === "strlen" || spec.t === "arraysum" || spec.t === "arraylen") return [spec.a];
  if (spec.t === "enumCase") return [spec.on, ...Object.values(spec.cases).flatMap(specDeps)];
  return [];
}

// fit an ENUM-conditional value: partition rows by an enum field's value, fit a per-case spec. A case is a
// CONSTANT of ANY type (published=status==live → boolean; tier name → string) when the target is invariant
// within the case; a numeric case that VARIES falls back to fitFormula (fee=method?rate*qty:flat).
export function fitEnumConditional(ok, target, enumNames, numNames) {
  for (const on of enumNames) {
    const groups = {}; for (const t of ok) { if (t.targetRecord[target] === undefined) continue; const v = String(t.targetRecord[on]); (groups[v] ||= []).push(t); }
    const values = Object.keys(groups); if (values.length < 2) continue;
    const cases = {}; let allFit = true;
    for (const v of values) {
      const g = groups[v];
      const distinct = [...new Set(g.map((t) => JSON.stringify(t.targetRecord[target])))];
      let gspec = null;
      if (distinct.length === 1) gspec = { t: "const", v: g[0].targetRecord[target] };  // ANY-type constant (boolean/string/number)
      else { // varies within the case → only a numeric formula can explain it
        const grows = g.map((t) => ({ y: Number(t.targetRecord[target]), x: Object.fromEntries(numNames.filter((n) => n !== target).map((n) => [n, Number(t.targetRecord[n])])) })).filter((r) => Number.isFinite(r.y) && Object.values(r.x).every(Number.isFinite));
        gspec = grows.length >= 3 ? fitFormula(grows) : null;
      }
      if (!gspec) { allFit = false; break; } cases[v] = gspec;
    }
    if (allFit && new Set(Object.values(cases).map((s) => JSON.stringify(s))).size > 1) return { t: "enumCase", on, cases };
  }
  return null;
}

// fit a NUMERIC field derived from an ARRAY field: sum(items) or count(items). rows: [{y:number, rec}].
export function fitArrayComputed(rows, arrNames) {
  const varied = rows.some((r) => r.y !== rows[0].y); if (!varied) return null;
  for (const g of arrNames) {
    if (rows.every((r) => Array.isArray(r.rec[g]) && Math.abs(r.rec[g].reduce((s, x) => s + Number(x), 0) - r.y) < 1e-6)) return { t: "arraysum", a: g };
    if (rows.every((r) => Array.isArray(r.rec[g]) && r.rec[g].length === r.y)) return { t: "arraylen", a: g };
  }
  return null;
}

// fit a NUMERIC field derived from a STRING (wordcount = words(body), or length(field)). rows: [{y:number, rec}].
export function fitStringMetric(rows, srcNames) {
  const varied = rows.some((r) => r.y !== rows[0].y); if (!varied) return null; // a constant isn't a metric
  for (const g of srcNames) {
    if (rows.every((r) => r.rec[g] != null && String(r.rec[g]).split(/\s+/).filter(Boolean).length === r.y)) return { t: "words", a: g };
    if (rows.every((r) => r.rec[g] != null && String(r.rec[g]).length === r.y)) return { t: "strlen", a: g };
  }
  return null;
}

// fit a derived STRING field: y == T(sourceField), or y == a + sep + b. rows: [{ y:string, rec }].
export function fitStringDerivation(rows, srcNames) {
  for (const g of srcNames) for (const [fn, f] of Object.entries(STR_T)) {
    if (rows.every((r) => r.rec[g] != null && f(String(r.rec[g])) === r.y) && rows.some((r) => String(r.rec[g]) !== r.y)) return { t: "strT", fn, a: g };
  }
  for (const a of srcNames) for (const b of srcNames) {
    if (a === b) continue; const r0 = rows[0], va = String(r0.rec[a]), vb = String(r0.rec[b]);
    if (r0.y.startsWith(va) && r0.y.endsWith(vb) && r0.y.length >= va.length + vb.length) {
      const sep = r0.y.slice(va.length, r0.y.length - vb.length);
      if (rows.every((r) => String(r.rec[a]) + sep + String(r.rec[b]) === r.y)) return { t: "concat", a, sep, b };
    }
  }
  return null;
}
