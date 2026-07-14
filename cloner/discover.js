#!/usr/bin/env node
// DISCOVERY ENGINE — the redesigned gate. Instead of predicting behaviors and adjudicating the guesses,
// it DISCOVERS by disagreement: generate → diff live-target vs a shadow model → mine the divergence into
// typed behaviors WITH CONTENT → falsify on fresh data → learn the state machine → build a LEARNED MODEL
// and re-diff to measure convergence. The target IS the oracle (a divergence is objectively real), so
// there is no answer key. Writes to the target → owned/sandbox only (guardrails-gated).
//
//   node cloner/discover.js --base <owned-url> --paths /orders,/users --out <dir> [--authorized]
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { httpResponder, echoModel, differential, listOf } from "./lib/discover/differential.js";
import { generateScenarios, freshValid } from "./lib/discover/generate.js";
import { mineBehaviors } from "./lib/discover/invariants.js";
import { falsifyAll, discoverUnique, discoverAtLeastOneOf, discoverConditionalFreeze, detectFullReplacePut } from "./lib/discover/falsify.js";
import { probeCoverage } from "./lib/discover/coverage.js";
import { evalSpec, specDeps } from "./lib/discover/formula.js";
import { learnTransitions, conformanceCheck } from "./lib/discover/automata.js";
import { TRANSFORMS } from "./lib/transforms.js";
import { isOwnedHost, writeSafetyManifest } from "./lib/guardrails.js";

const isNum = (f) => /number|int|float|decimal/.test(String(f.type || ""));

// build the LEARNED MODEL: an echo store that APPLIES the discovered behaviors. Re-diffing the target
// against this converged model surfaces only RESIDUAL (still-unexplained) divergences — the honesty gap.
export function buildLearnedModel(resource, behaviors, { unsupported = {} } = {}) {
  const store = new Map(); let seq = 0; const seen = {}; // uniqueness sets
  const unsup = unsupported; // { method: status } the target consistently rejects at the route level — mirror it
  const byType = (t) => behaviors.filter((b) => b.type === t);
  const uniqFields = byType("uniqueness").filter((b) => !b.compound).map((b) => b.target);
  const ciUniq = new Set(byType("uniqueness").filter((b) => !b.compound && b.ci).map((b) => b.target)); // case-INSENSITIVE uniqueness (Bob@x == bob@x)
  const uk = (f, v) => (ciUniq.has(f) ? String(v).toLowerCase() : String(v));    // uniqueness key: case-fold when ci
  const compoundKeys = byType("uniqueness").filter((b) => b.compound).map((b) => b.fields); // [[a,b], ...]
  const caps = byType("rejected-value");
  const transitions = behaviors.find((b) => b.type === "transitions" || b.type === "illegal-transition");
  const allowed = transitions?.allowed;
  const p = resource.path.replace(/^\//, "");
  // evaluate computed + string-derived fields in DEPENDENCY order (total ← subtotal; slug ← name)
  const computed = behaviors.filter((b) => b.type === "computed" || b.type === "str-derived");
  const orderedComputed = (() => {
    const done = new Set(), order = [];
    const names = new Set(computed.map((c) => c.target));
    const visit = (c, seen = new Set()) => { if (done.has(c.target) || seen.has(c.target)) return; seen.add(c.target); for (const d of specDeps(c.spec)) if (names.has(d)) { const dc = computed.find((x) => x.target === d); if (dc) visit(dc, seen); } if (!done.has(c.target)) { done.add(c.target); order.push(c); } };
    for (const c of computed) visit(c); return order;
  })();
  const declared = (resource.fields || []).map((f) => f.name);
  const enumOf = {}; for (const f of resource.fields || []) if (f.enum) enumOf[f.name] = f.enum; // for enum-coerce + enum-reject
  const apply = (body) => {
    const r = { ...body };
    for (const b of byType("default")) if (!b.mangled && r[b.target] == null) r[b.target] = b.value; // fill-when-absent (non-mangled: filled before transforms)
    for (const b of byType("default-ref")) if (r[b.target] == null && r[b.from] != null) r[b.target] = r[b.from]; // copy another field when absent (displayName ← username)
    for (const b of byType("forced-default")) r[b.target] = b.value;                          // override always
    for (const b of byType("enum-coerce")) if (r[b.target] != null && !(enumOf[b.target] || []).map(String).includes(String(r[b.target]))) r[b.target] = b.default; // out-of-enum value → default
    for (const b of byType("transform")) if (r[b.target] != null) r[b.target] = TRANSFORMS[b.fn](r[b.target]);
    for (const b of byType("clamp")) if (r[b.target] != null && Number.isFinite(Number(r[b.target]))) { let v = Number(r[b.target]); if (b.max != null) v = Math.min(v, b.max); if (b.min != null) v = Math.max(v, b.min); r[b.target] = v; }
    for (const b of byType("zero-sentinel")) if (Number(r[b.target]) === 0) r[b.target] = b.value;
    for (const b of byType("step-round")) if (r[b.target] != null && Number.isFinite(Number(r[b.target]))) { const fn = { ceil: Math.ceil, floor: Math.floor, round: Math.round }[b.mode]; r[b.target] = fn(Number(r[b.target]) / b.step) * b.step; }
    for (const b of byType("truncate")) if (r[b.target] != null) r[b.target] = String(r[b.target]).slice(0, b.length);
    for (const b of byType("array-dedup")) if (Array.isArray(r[b.target])) { const seen = new Set(); r[b.target] = r[b.target].filter((x) => { const k = JSON.stringify(x); return seen.has(k) ? false : (seen.add(k), true); }); } // drop duplicate items on write
    for (const b of byType("default")) if (b.mangled && r[b.target] == null) r[b.target] = b.value; // mangled fields default AFTER their transforms → the observed default value is used verbatim, not re-mangled
    for (const b of orderedComputed) r[b.target] = evalSpec(b.spec, r); // eval over r → chained deps already set
    for (const f of declared) if (!(f in r)) r[f] = null;                                      // server returns all columns (null if absent)
    for (const b of byType("ignored-input")) delete r[b.target];
    for (const b of byType("server-set")) if (!(b.target in r)) r[b.target] = null;
    for (const b of byType("not-returned")) delete r[b.target];
    for (const b of byType("conditional-field")) if (String(r[b.whenField]) !== String(b.whenValue)) delete r[b.target]; // field present only under its gate condition
    return r;
  };
  const globalLimit = behaviors.find((b) => b.type === "global-limit");
  const softDelete = behaviors.find((b) => b.type === "soft-delete"); const softDeletedIds = new Set();
  const pagination = { limit: byType("pagination").find((b) => b.subtype === "limit"), offset: byType("pagination").find((b) => b.subtype === "offset"), defaultLimit: byType("pagination").find((b) => b.subtype === "default-limit"), page: byType("pagination").find((b) => b.subtype === "page"), cursor: byType("pagination").find((b) => b.subtype === "cursor") };
  const recId = (r) => Number(r?.id ?? r?._id ?? r?.uuid ?? r?.pk);
  const rangeFilters = byType("range-filter");
  const sortBeh = behaviors.find((b) => b.type === "list-sort");
  const defaultSort = behaviors.find((b) => b.type === "list-default-sort");
  const filterBehs = byType("list-filter");
  const searchBehs = byType("list-search");
  const projection = behaviors.find((b) => b.type === "list-projection");
  const envelope = behaviors.find((b) => b.type === "list-envelope");
  const countHeader = behaviors.find((b) => b.type === "list-count-header");
  const cmp = (av, bv) => (Number.isFinite(Number(av)) && Number.isFinite(Number(bv))) ? Number(av) - Number(bv) : String(av) > String(bv) ? 1 : String(av) < String(bv) ? -1 : 0;
  const filterMatch = (x, fb, v) => { if (fb.multi) return v.split(",").includes(String(x)); const op = fb.op || "eq";
    return op === "gt" ? Number(x) > Number(v) : op === "lt" ? Number(x) < Number(v) : op === "ne" ? String(x) !== v : op === "prefix" ? String(x).startsWith(v) : op === "ci-eq" ? String(x).toLowerCase() === String(v).toLowerCase() : String(x) === v; };
  return async ({ method, path, body }) => {
    const [pathname, qs] = path.split("?");
    const m = pathname.match(/^\/([^/]+)(?:\/(.+))?$/); if (!m) return { status: 404, body: null };
    const id = m[2] != null ? decodeURIComponent(m[2]) : null;
    const params = new URLSearchParams(qs || "");
    if (unsup[method]) return { status: unsup[method], body: { error: "not available" } }; // target consistently rejects this method
    if (method === "GET" && id == null) { // honor recovered COLLECTION semantics: sort → filter/search → offset → limit → envelope
      let list = [...store.keys()].filter((k) => !softDeletedIds.has(k)).map((k) => store.get(k)); // soft-deleted records are hidden from the list
      const fullCount = list.length; // total records in the store (before filter/search)
      if (sortBeh && params.get(sortBeh.param) != null) { const fs = params.get(sortBeh.param).split(","); list = [...list].sort((a, b) => { for (const f of fs) { const c = cmp(a?.[f], b?.[f]); if (c) return c; } return 0; }); if (sortBeh.orderParam && params.get(sortBeh.orderParam) === "desc") list.reverse(); } // explicit ?sort (comma-split multi-field + optional desc via order param)
      else if (defaultSort) { list = [...list].sort((a, b) => cmp(a?.[defaultSort.field], b?.[defaultSort.field])); if (defaultSort.dir === "desc") list.reverse(); } // default ordering
      for (const fb of filterBehs) if (params.has(fb.param)) { const v = params.get(fb.param); list = list.filter((r) => filterMatch(r?.[fb.field], fb, v)); } // op ∈ eq/ne/gt/lt/prefix/ci-eq + multi(IN)
      for (const sb of searchBehs) if (params.has(sb.param)) { const v = params.get(sb.param); list = list.filter((r) => String(r?.[sb.field]).includes(v)); }
      for (const rf of rangeFilters) if (params.get(rf.param) != null) { const v = Number(params.get(rf.param)); list = list.filter((r) => rf.bound === "min" ? Number(r?.[rf.field]) >= v : Number(r?.[rf.field]) <= v); } // ?minF/?maxF range bound
      if (pagination.cursor && params.get(pagination.cursor.param) != null) { const cv = Number(params.get(pagination.cursor.param)); list = list.filter((r) => recId(r) > cv); } // keyset cursor: records after id N
      const matchCount = list.length; // count of matches (after filter/search/cursor, before paging)
      if (pagination.page && params.get(pagination.page.param) != null) { const nn = Number(params.get(pagination.page.param)); list = list.slice((nn - 1) * pagination.page.size, nn * pagination.page.size); } // page-NUMBER pagination
      if (pagination.offset && params.get(pagination.offset.param) != null) list = list.slice(Number(params.get(pagination.offset.param)) || 0);
      if (pagination.limit && params.get(pagination.limit.param) != null) list = list.slice(0, Math.max(0, Number(params.get(pagination.limit.param))));
      else if (pagination.defaultLimit) list = list.slice(0, pagination.defaultLimit.value); // default page size when no explicit limit
      if (projection) list = list.map((r) => Object.fromEntries(projection.fields.filter((f) => f in r).map((f) => [f, r[f]]))); // list VIEW projects fewer fields than detail
      const metaVal = (m) => m.kind === "count" ? matchCount : m.kind === "count-total" ? fullCount : m.kind === "hasMore" ? list.length < matchCount : m.value;
      const wrapped = envelope ? { [envelope.arrayKey]: list, ...Object.fromEntries((envelope.meta || []).map((m) => [m.key, metaVal(m)])) } : list;
      return { status: 200, body: wrapped, ...(countHeader ? { headers: { [countHeader.name]: String(matchCount) } } : {}) }; // list total in a header
    }
    if (method === "GET") { const v = store.get(id); return v ? { status: 200, body: v } : { status: 404, body: null }; }
    if (method === "POST") {
      if (globalLimit && store.size >= globalLimit.max) return { status: 422, body: { error: `store full (max ${globalLimit.max})` } }; // store-level cap
      for (const cr of byType("conditional-required")) { if (body?.[cr.whenField] === cr.whenValue && (body?.[cr.target] == null || body?.[cr.target] === "")) return { status: 422, body: { error: `${cr.target} required when ${cr.whenField}=${cr.whenValue}` } }; }
      for (const g of byType("at-least-one-of")) { if (!g.fields.some((f) => body?.[f] != null && body?.[f] !== "")) return { status: 422, body: { error: `at least one of ${g.fields.join(", ")} required` } }; }
      for (const cf of byType("cross-field")) { const l = body?.[cf.left], r = body?.[cf.right]; if (l != null && r != null) { const ln = Number(l), rn = Number(r); const cmp = Number.isFinite(ln) && Number.isFinite(rn) ? ln - rn : String(l) > String(r) ? 1 : String(l) < String(r) ? -1 : 0; if (cf.op === ">" ? cmp <= 0 : cmp < 0) return { status: 422, body: { error: `${cf.left} must be ${cf.op} ${cf.right}` } }; } }
      for (const c of caps) {
        if (c.kind === "enum") { if (body?.[c.target] != null && !(enumOf[c.target] || []).map(String).includes(String(body[c.target]))) return { status: 422, body: { error: `${c.target} not a valid value` } }; continue; } // out-of-enum → reject
        if (c.bound === "maxLength") { if (body?.[c.target] != null && String(body[c.target]).length > c.value) return { status: 422, body: { error: `${c.target} too long` } }; continue; }
        if (c.bound === "minLength") { if (body?.[c.target] != null && String(body[c.target]).length < c.value) return { status: 422, body: { error: `${c.target} too short` } }; continue; }
        if (c.direction === "step") { const n = Number(body?.[c.target]); if (Number.isFinite(n) && n % c.value !== 0) return { status: 422, body: { error: `${c.target} must be a multiple of ${c.value}` } }; continue; }
        const v = Number(body?.[c.target]); if (Number.isFinite(v) && ((c.bound === "max" && v > c.value) || (c.bound === "min" && v < c.value))) return { status: 422, body: { error: `${c.target} out of range` } };
      }
      for (const f of uniqFields) { if (body?.[f] != null && seen[f]?.has(uk(f, body[f]))) return { status: 409, body: { error: `${f} taken` } }; }
      for (const key of compoundKeys) { const tup = key.map((f) => String(body?.[f])).join("|"); if (seen[key.join("+")]?.has(tup)) return { status: 409, body: { error: `${key.join("+")} taken` } }; }
      const idServerSet = behaviors.some((b) => ["ignored-input", "server-set"].includes(b.type) && b.target === "id");
      const rid = (!idServerSet && body?.id != null) ? body.id : ++seq; // server-set id → always assign our own
      const rec = { ...apply(body), id: rid };
      for (const f of uniqFields) if (body?.[f] != null) (seen[f] ||= new Set()).add(uk(f, body[f]));
      for (const key of compoundKeys) (seen[key.join("+")] ||= new Set()).add(key.map((f) => String(body?.[f])).join("|"));
      store.set(String(rid), rec);
      const createProj = behaviors.find((b) => b.type === "create-projection");
      const resp = createProj ? Object.fromEntries(Object.entries(rec).filter(([k]) => !createProj.hidden.includes(k))) : rec; // create response projects a subset; detail keeps all
      return { status: 201, body: resp };
    }
    if (method === "PUT") {
      const v = store.get(id); if (!v) return { status: 404, body: null };
      if (behaviors.some((b) => b.type === "put-full-replace")) { const req = (resource.fields || []).filter((f) => f.required).map((f) => f.name); if (req.some((rf) => body?.[rf] == null)) return { status: 400, body: { error: "full replace requires all fields" } }; }
      if (allowed && transitions?.field && body?.[transitions.field] != null) { const from = v[transitions.field], to = body[transitions.field]; if (from !== to && !(allowed[from] || []).includes(to)) return { status: 422, body: { error: `illegal transition ${from} → ${to}` } }; }
      const merged = { ...v, ...body };
      for (const b of byType("immutable")) merged[b.target] = v[b.target];                                  // change ignored — keep the created value
      for (const b of byType("conditional-immutable")) if (v[b.whenField] === b.whenValue) merged[b.target] = v[b.target]; // frozen only while in this state (evaluated on the PRE-put state, so a PUT that enters the state can still set it)
      for (const b of byType("transform")) if (body && b.target in body && merged[b.target] != null) merged[b.target] = TRANSFORMS[b.fn](merged[b.target]); // re-normalize a freshly-sent field
      for (const b of byType("clamp")) if (body && b.target in body && Number.isFinite(Number(merged[b.target]))) { let x = Number(merged[b.target]); if (b.max != null) x = Math.min(x, b.max); if (b.min != null) x = Math.max(x, b.min); merged[b.target] = x; }
      for (const b of byType("zero-sentinel")) if (body && b.target in body && Number(merged[b.target]) === 0) merged[b.target] = b.value;
      for (const b of byType("step-round")) if (body && b.target in body && Number.isFinite(Number(merged[b.target]))) { const fn = { ceil: Math.ceil, floor: Math.floor, round: Math.round }[b.mode]; merged[b.target] = fn(Number(merged[b.target]) / b.step) * b.step; }
      for (const b of byType("truncate")) if (body && b.target in body && merged[b.target] != null) merged[b.target] = String(merged[b.target]).slice(0, b.length);
      for (const b of byType("default-ref")) if (merged[b.target] == null && merged[b.from] != null) merged[b.target] = merged[b.from];
      const frozen = new Set(byType("frozen").map((b) => b.target));
      for (const b of orderedComputed) if (!frozen.has(b.target)) merged[b.target] = evalSpec(b.spec, merged); // re-derive computed on update, EXCEPT frozen-after-create fields
      const rec = { ...merged, id: v.id }; store.set(id, rec); return { status: 200, body: rec };
    }
    if (method === "DELETE") {
      const guard = behaviors.find((b) => b.type === "delete-guard");
      if (guard) { const v = store.get(id); const initial = byType("forced-default").find((b) => b.target === guard.target)?.value; if (v && initial != null && v[guard.target] !== initial) return { status: 409, body: { error: "delete not allowed in this state" } }; }
      if (softDelete) { const v = store.get(id); if (v) { if (softDelete.markerField) v[softDelete.markerField] = softDelete.markerValue; softDeletedIds.add(String(id)); } return { status: 200, body: { deleted: id } }; } // KEEP the record, hide from list
      store.delete(id); return { status: 200, body: { deleted: id } };
    }
    return { status: 405, body: null };
  };
}

// which fields are genuinely NONDETERMINISTIC (a clone can't reproduce their exact value: a counter id,
// a clock timestamp)? Narrow + evidence-based: matches the system-field name shape AND is confirmed to
// VARY across two fresh creates. Everything else that mismatches is surfaced as a contentGap, not hidden.
const SYS_FIELD = /^(id|_id|uuid|guid|pk)$|(_at$|^created|^updated|^modified|timestamp)/i;
async function detectNondeterministic(responder, resource) {
  const mk = async () => { const r = await responder({ method: "POST", path: resource.path, body: freshValid(resource) }); return r.status < 300 ? (r.body?.data ?? r.body) : null; };
  const a = await mk(), b = await mk(), nd = new Set();
  if (a && b && typeof a === "object" && typeof b === "object") for (const k of Object.keys(a)) if (SYS_FIELD.test(k) && String(a[k]) !== String(b[k])) nd.add(k);
  return nd;
}

// LIST-QUERY honesty check — does the learned model apply each collection query-param the SAME WAY the
// target does? Measured RELATIVE to each responder's OWN baseline list (never absolute counts — the live
// target carries records from the whole run while a fresh model starts empty). Each convention probe is a
// controlled effect (limit → caps to 2; offset → skips 2; sort → ascending & reordered; filter → matching
// subset); a disagreement is a missed collection rule → ruleResidual (so a paginating target can't false-green).
const idOfRec = (r) => { if (!r || typeof r !== "object") return null; for (const k of ["id", "_id", "uuid", "pk"]) if (r[k] != null) return r[k]; return null; };
const idsAscending = (arr) => { let p = -Infinity; for (const r of arr) { const v = Number(idOfRec(r)); if (!Number.isFinite(v) || v < p) return false; p = v; } return true; };
const LIMIT_PARAMS = ["limit", "per_page", "perPage", "page_size", "pageSize", "size", "top", "count"];
async function listQueryResidual(target, model, resource) {
  const fields = resource.fields || [];
  const enumF = fields.filter((f) => f.enum?.length), numF = fields.filter(isNum);
  const strF = fields.filter((f) => !f.enum && !isNum(f) && f.type !== "email" && !/email|password|passwd|secret|token|confirm/i.test(f.name) && typeof (resource.validSample || {})[f.name] === "string");
  const sortField = (numF[0] || strF[0])?.name;
  const filterF = enumF[0];
  const probes = [];
  for (const q of LIMIT_PARAMS) probes.push({ kind: "limit", qs: `${q}=2` });
  for (const q of ["offset", "skip", "start"]) probes.push({ kind: "offset", qs: `${q}=2` });
  if (sortField) for (const q of ["sort", "sort_by", "sortBy", "order_by", "orderBy"]) probes.push({ kind: "sort", qs: `${q}=${encodeURIComponent(sortField)}`, field: sortField });
  if (filterF) probes.push({ kind: "filter", qs: `${filterF.name}=${encodeURIComponent(filterF.enum[0])}`, field: filterF.name, value: String(filterF.enum[0]) });
  const asc = (xs) => [...xs].sort((a, b) => (Number.isFinite(Number(a)) && Number.isFinite(Number(b)) ? Number(a) - Number(b) : String(a) > String(b) ? 1 : String(a) < String(b) ? -1 : 0));
  const effect = async (R) => {
    for (let k = 0; k < 6; k++) { const b = freshValid(resource); enumF.forEach((f) => { b[f.name] = f.enum[k % f.enum.length]; }); numF.forEach((f, j) => { b[f.name] = (k * 37 + j * 13 + 7) % 41; }); await R({ method: "POST", path: resource.path, body: b }); } // vary ALL numerics NON-monotonically (so ?sort reorders these seeds) and spanning (so ?min<F> splits)
    const raw = async (qs) => (await R({ method: "GET", path: resource.path + (qs ? `?${qs}` : "") })).body;
    const list = async (qs) => listOf(await raw(qs)) ?? [];
    const baseRaw = await raw(""), base = listOf(baseRaw) ?? [], L = base.length, sig = {};
    for (const pr of probes) {
      const arr = await list(pr.qs), len = arr.length, vals = arr.map((r) => r?.[pr.field]);
      sig[pr.qs] = pr.kind === "limit" ? (L > 2 && len === 2)
        : pr.kind === "offset" ? (L > 2 && len === L - 2)
        : pr.kind === "sort" ? (len === L && L >= 2 && String(vals) === String(asc(vals)) && String(vals) !== String(base.map((r) => r?.[pr.field])))
        : (len > 0 && len < L && arr.every((r) => String(r?.[pr.field]) === pr.value));
    }
    // K — response SHAPE: bare array vs the exact ENVELOPE key set (a missing/extra meta key is a divergence).
    // Only when the response is genuinely a LIST (listOf non-null) — never compare error/non-list bodies.
    sig["__shape"] = listOf(baseRaw) == null ? "n/a" : Array.isArray(baseRaw) ? "bare" : Object.keys(baseRaw).sort().join(",");
    // O — list ITEM field set (a projected list vs a full-record list is a real divergence)
    sig["__fields"] = base.length ? Object.keys(base[0]).sort().join(",") : "";
    // D — list total in a response HEADER (X-Total-Count): does a count header matching the length exist?
    const bh = (await R({ method: "GET", path: resource.path })).headers;
    sig["__countheader"] = bh && Object.entries(bh).some(([k, v]) => /count|total/i.test(k) && Number(v) === L && L >= 1) ? "yes" : "no";
    // A — envelope COUNT semantic: under a filter, does the count key drop to the subset (filtered) or stay
    // at the full store count (total)? The value is stripped from the array diff, so verify it here.
    if (!Array.isArray(baseRaw) && baseRaw && typeof baseRaw === "object" && filterF) {
      const countKey = Object.keys(baseRaw).find((k) => typeof baseRaw[k] === "number" && baseRaw[k] === L);
      if (countKey) { const fr = await raw(`${filterF.name}=${encodeURIComponent(filterF.enum[0])}`), fArr = listOf(fr) ?? []; sig["__count"] = fr && !Array.isArray(fr) && fArr.length < L ? (fr[countKey] === fArr.length ? "filtered" : fr[countKey] === L ? "full" : "other") : "n/a"; }
    }
    // B — page-number pagination: ?page=1 and ?page=2 return disjoint, equal-size pages (< L)
    { let pg = "no"; for (const q of ["page", "pageNumber", "page_number", "p"]) { const a1 = await list(`${q}=1`), a2 = await list(`${q}=2`); if (a1.length > 0 && a1.length < L && a2.length > 0 && a1.length === a2.length && String(a1.map(idOfRec)) !== String(a2.map(idOfRec))) { pg = "yes"; break; } } sig["__page"] = pg; }
    // C — range filter: ?min<F>=mid returns a proper subset all >= mid
    { let rg = "no"; for (const nf of numF) { const F = nf.name, mid = Number.isFinite(Number((resource.validSample || {})[F])) ? Number((resource.validSample || {})[F]) : 40, cap = F[0].toUpperCase() + F.slice(1); for (const mp of [`min${cap}`, `${F}_min`, `${F}_gte`]) { const a = await list(`${mp}=${mid}`); if (a.length > 0 && a.length < L && a.every((r) => Number(r?.[F]) >= mid)) { rg = "yes"; break; } } if (rg === "yes") break; } sig["__range"] = rg; }
    // F — multi-value IN filter: ?enum=a,b returns items with BOTH values present
    { let inn = "no"; if (filterF && filterF.enum.length >= 2) { const a = await list(`${filterF.name}=${encodeURIComponent(filterF.enum[0])},${encodeURIComponent(filterF.enum[1])}`); const present = new Set(a.map((r) => String(r?.[filterF.name]))); if (a.length > 0 && a.length < L && [filterF.enum[0], filterF.enum[1]].every((v) => present.has(String(v)))) inn = "yes"; } sig["__in"] = inn; }
    // L — default page size: some limit-param override returns MORE than the unparam'd baseline ⇒ default cap
    let bigLen = L; for (const q of LIMIT_PARAMS) bigLen = Math.max(bigLen, (await list(`${q}=100000`)).length);
    sig["__deflimit"] = L >= 2 && bigLen > L;
    // L — default order: the baseline is REORDERED from insertion (id sequence not ascending)
    sig["__deforder"] = L >= 4 && !idsAscending(base);
    // M — filter/search on a NON-enum string field, using an OBSERVED value (unique per record ⇒ subset of 1)
    for (const f of strF) { const val = base.map((r) => r?.[f.name]).find((v) => v != null); if (val == null) continue;
      const filt = await list(`${f.name}=${encodeURIComponent(val)}`); sig[`filt:${f.name}`] = filt.length > 0 && filt.length < L && filt.every((r) => String(r?.[f.name]) === String(val));
      for (const sp of ["q", "search", "query", "term"]) { const s = await list(`${sp}=${encodeURIComponent(val)}`); sig[`srch:${sp}:${f.name}`] = s.length > 0 && s.length < L && s.every((r) => String(r?.[f.name]).includes(String(val))); }
    }
    return sig;
  };
  const ts = await effect(target), ms = await effect(model);
  const keys = new Set([...Object.keys(ts), ...Object.keys(ms)]);
  return [...keys].reduce((n, k) => n + (String(ts[k]) !== String(ms[k]) ? 1 : 0), 0); // string compare handles bool sigs AND the __fields key set
}

// GLOBAL-LIMIT detection — a store-level cap (only N records exist, ever). Fire fresh VALID bodies: if
// creates succeed a few times then a FRESH valid body is uniformly rejected (not this body — the store is
// full), it's a global cap at N. Run FIRST (freshest target state) since the limit trips mid-discovery and
// then corrupts every later probe. A per-field/uniqueness rejection fails create #1 (ok<2) or lets a fresh
// body through → not mistaken for a global cap. NOTE: this probe saturates a truly-capped store — so other
// rules on that resource are honestly UNDER-probed (the limit is now NAMED, not a mystery residual).
async function detectGlobalLimit(responder, resource) {
  const p = resource.path; let ok = 0;
  for (let i = 0; i < 12; i++) {
    const r = await responder({ method: "POST", path: p, body: freshValid(resource) });
    if (r.status < 300) { ok++; continue; }
    if (![400, 422, 403, 409].includes(r.status) || ok < 2) return null;    // create #1 failing / a hard error → not a store cap
    const c1 = await responder({ method: "POST", path: p, body: freshValid(resource) });
    const c2 = await responder({ method: "POST", path: p, body: freshValid(resource) });
    if ([400, 422, 403, 409].includes(c1.status) && [400, 422, 403, 409].includes(c2.status)) return { type: "global-limit", target: "__store__", max: ok, evidence: `${ok} creates then fresh valid bodies uniformly rejected → store-level cap` };
    return null;                                                            // a fresh body succeeded → not a hard cap (per-body rule / transient)
  }
  return null;                                                             // all succeeded → no low global cap
}

// discover one resource: mine → (merge verified proposals) → falsify → learn transitions → converge.
// `proposals` are typed candidate behaviors from an LLM/heuristic (infer-logic.js). They are NOT trusted
// — they enter the SAME falsification gauntlet as mined candidates; only survivors on FRESH data merge.
export async function discoverResource(responder, resource, { random = 6, proposals = [] } = {}) {
  const globalLimit = await detectGlobalLimit(responder, resource); // FIRST — on the freshest target state (a low cap trips mid-run and corrupts later probes)
  const dr = await differential(responder, echoModel(), generateScenarios(resource, { random }));
  let behaviors = await falsifyAll(responder, resource, mineBehaviors(dr, resource));
  // per-field uniqueness: probe EVERY settable field so multi-unique targets recover ALL keys (not just email)
  const uniques = await discoverUnique(responder, resource);
  behaviors = [...behaviors.filter((b) => b.type !== "uniqueness"), ...uniques];
  const atLeastOne = await discoverAtLeastOneOf(responder, resource); // group where ≥1 member must be present (phone OR email)
  if (atLeastOne) behaviors.push(atLeastOne);
  for (const cf of await discoverConditionalFreeze(responder, resource)) if (!behaviors.some((b) => b.type === "immutable" && b.target === cf.target)) behaviors.push(cf); // state-dependent field freeze (title frozen once published)
  if (proposals.length) { // HYBRID: the LLM proposes, the loop falsifies
    const marked = proposals.map((p) => ({ ...p, needsBoundary: p.type === "rejected-value" ? true : p.needsBoundary, needsNarrowing: p.type === "uniqueness" ? true : p.needsNarrowing }));
    const verified = await falsifyAll(responder, resource, marked);
    const have = new Set(behaviors.map((b) => `${b.type}/${b.target}`));
    for (const v of verified) { const active = v.confidence === "verified-fresh" || v.value !== undefined || (v.type === "uniqueness" && !v.needsNarrowing); if (active && !have.has(`${v.type}/${v.target}`)) { behaviors.push({ ...v, source: "proposed" }); have.add(`${v.type}/${v.target}`); } }
  }
  if (globalLimit) behaviors.push(globalLimit); // NAME the store-level cap so it's an enforced rule, not a mystery residual
  // automata: replace the single illegal edge with the COMPLETE learned transition graph
  const enumF = (resource.fields || []).find((f) => f.enum?.length);
  if (enumF) {
    const machine = await learnTransitions(responder, resource, enumF.name);
    if (machine) {
      const conformance = await conformanceCheck(responder, resource, enumF.name, machine);
      behaviors = [...behaviors.filter((b) => b.type !== "illegal-transition"), { type: "transitions", target: enumF.name, field: enumF.name, ...machine, conformance, evidence: `lifecycle ${JSON.stringify(machine.allowed)} — ${conformance.completeness}` }];
      if (await detectFullReplacePut(responder, resource, enumF.name, machine)) behaviors.push({ type: "put-full-replace", target: enumF.name, evidence: "partial PUT rejected; full-record PUT accepted" });
    }
  }
  // CONVERGE + HONEST residual buckets. The old metric filtered server-set/ignored fields BY TYPE, which
  // silently HID a field the miner mislabeled (a reverse-slug filed as server-set read as "converged").
  // Now: status/rule divergences → ruleResidual (must be 0); a field the model can't reproduce → a
  // COUNTED contentGap (surfaced, not hidden); only genuinely nondeterministic server values (id,
  // timestamps — name-matched AND empirically varying) are excluded, and even those are NAMED.
  const mStatus = {}; for (const t of dr.traces) (mStatus[t.step.method] ||= []).push(t.targetStatus);
  const unsupported = {}; // a method the target CONSISTENTLY rejects at the route level (403/404/405) → mirror it
  for (const [mth, ss] of Object.entries(mStatus)) { const uniq = [...new Set(ss)]; if (ss.length && uniq.length === 1 && [403, 404, 405].includes(uniq[0])) unsupported[mth] = uniq[0]; }
  const nondet = await detectNondeterministic(responder, resource);
  const reconverge = await differential(responder, buildLearnedModel(resource, behaviors, { unsupported }), generateScenarios(resource, { random }));
  const errorProse = new Set(["error", "errors", "message", "deleted"]);
  let ruleResidual = 0; const contentGaps = new Set(), nondeterministic = new Set();
  for (const d of reconverge.divergences) {
    if (d.kind === "status") { ruleResidual++; continue; }         // a rule the model got wrong
    if (d.kind === "list-length" || d.kind === "list-members") continue; // list/query dimension → measured relative-to-baseline below (absolute counts are confounded by the target's accumulated state)
    const f = d.field;
    if (errorProse.has(f)) continue;                                // cosmetic error text
    if (nondet.has(f)) { nondeterministic.add(f); continue; }       // id/timestamps — unrecoverable by nature, NAMED
    contentGaps.add(f);                                             // a field value/formula the model couldn't reproduce — SURFACED
  }
  ruleResidual += await listQueryResidual(responder, buildLearnedModel(resource, behaviors, { unsupported }), resource); // collection query-param rules the model fails to reproduce (relative-to-baseline, accumulation-immune)
  const bucketOf = (t) => { const r = t.targetRecord; const keys = r && typeof r === "object" ? Object.keys(r.errors || r.error && { error: 1 } || r).sort().join(",") : typeof r; return `${t.targetStatus}:${keys}`; };
  const buckets = [...new Set(dr.traces.map(bucketOf))];
  const inputCoverage = probeCoverage(dr.traces, resource); // which input REGIONS the probe battery exercised — an untested region is where a hidden behavior can false-green
  const highRiskGaps = inputCoverage.gaps.filter((g) => g.severity === "high"); // abnormal per-oracle probe failures (vs systemic tool blind spots)
  // coverageVerdict CLOSES the honesty loop: the strict rule metric (ruleResidual/contentGaps) is UNCHANGED,
  // but a "green" is only reported clean when the risky input regions were actually tested. A green with ANY
  // untested risky region → "green-with-caveats" (the caveats = coverageGaps, severity-labelled). So no one
  // can read a bare "green" as "fully reproduced" when whole input regions were never exercised.
  const ruleGreen = ruleResidual === 0 && contentGaps.size === 0;
  // Method coverage (which HTTP ops were exercised) is a SURFACE axis, reported in coverageGaps but NOT
  // verdict-demoting — PATCH is never probed for ANY resource, so counting it would make a clean "green"
  // unreachable. The verdict tracks BEHAVIOR coverage (input regions + combinatorial), which is what "did we
  // test the risky inputs" means.
  const verdictGaps = inputCoverage.gaps.filter((g) => g.field !== "__method__");
  const coverageVerdict = !ruleGreen ? "not-green" : verdictGaps.length ? "green-with-caveats" : "green";
  return {
    behaviors, ruleResidual, contentGaps: [...contentGaps], nondeterministic: [...nondeterministic],
    residualDivergences: ruleResidual, // back-compat alias = the STRICT rule metric (no longer masks content misses)
    traceCount: dr.traces.length, coverage: { responseBuckets: buckets.length, buckets },
    inputCoverage, coverageGaps: inputCoverage.gaps, // honest lens: green is certified only over tested regions; these name the untested ones
    coverageVerdict, highRiskGaps, // coverageVerdict gates a bare "green" on risky-region coverage (rule metric untouched); highRiskGaps = the ACTIONABLE subset (systemic tool blind spots excluded)
  };
}

async function main() {
  const a = process.argv.slice(2), get = (f, d) => { const i = a.indexOf(f); return i >= 0 ? a[i + 1] : d; };
  const base = get("--base"), out = get("--out", "discovery"), authorized = a.includes("--authorized");
  if (!base) { console.error("usage: discover.js --base <url> --paths /a,/b --out <dir> [--authorized]"); process.exit(1); }
  const host = new URL(base).host;
  if (!isOwnedHost(host, { authorized })) { console.error(`REFUSED: ${host} is not an owned/authorized instance (this mode WRITES). Pass --authorized only for instances you own.`); process.exit(2); }
  const paths = (get("--paths", "") || "").split(",").filter(Boolean);
  const responder = httpResponder(base);
  fs.mkdirSync(out, { recursive: true });
  const report = { base, host, spec: "discover-1.0", resources: {} };
  for (const path of paths) {
    const resource = { path, fields: [], validSample: {} }; // in practice seeded by api-observe; minimal here
    const r = await discoverResource(responder, resource);
    report.resources[path] = r;
    console.log(`${path}: ${r.behaviors.length} behaviors discovered, ${r.residualDivergences} residual divergences (${r.traceCount} traces)`);
  }
  fs.writeFileSync(`${out}/discovery-report.json`, JSON.stringify(report, null, 2));
  writeSafetyManifest(out, { base, host, mode: "discover (writes)", throttleMs: 0, owned: authorized });
}
const isMain = process.argv[1] && (() => { try { return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]); } catch { return false; } })();
if (isMain) main().catch((e) => { console.error(e); process.exit(1); });
