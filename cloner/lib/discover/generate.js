// GENERATOR — produce metamorphic + boundary + random SCENARIOS whose divergences reveal behavior.
// Each scenario is tagged with the metamorphic FAMILY so the miner knows what class it probes. A valid
// seed body comes from the recovered contract (verify.js:synthValidSample) or a passed validSample.

let SEQ = 0;
const RUN = Math.random().toString(36).slice(2, 8);
export const freshTok = () => `${RUN}${++SEQ}`;
const freshEmail = () => `d${RUN}${++SEQ}@example.com`;
const isNum = (f) => /number|int|float|decimal/.test(String(f.type || ""));
const isEmail = (f) => f.type === "email" || /email/i.test(f.name);

// a fresh valid body: freshen EVERY non-enum, non-secret string field (not just email) so creates don't
// collide on an unseen unique key (sku/handle/slug-source) — else every scenario 409s. Secrets/tokens
// aren't unique and confirm-fields must mirror their base (freshening them independently breaks coupling).
export function freshValid(resource) {
  const b = { ...(resource.validSample || {}) };
  for (const f of resource.fields || []) {
    const v = b[f.name];
    if (f.enum || typeof v !== "string") continue;
    if (/password|passwd|secret|token|confirm/i.test(f.name)) continue;
    if (/^\d{4}-\d\d-\d\d/.test(v)) continue; // keep DATE-shaped values valid (mangling breaks cross-field date rules)
    b[f.name] = isEmail(f) ? freshEmail() : `${v.replace(/[ _-]?#?\S*$/, "") || "v"}-${freshTok()}`;
  }
  const ef = (resource.fields || []).find(isEmail);
  if (ef && b[ef.name] == null) b[ef.name] = freshEmail();
  for (const k of Object.keys(b)) { const m = k.match(/^(.*?)(confirm|confirmation)$/i); if (m && m[1] && m[1] in b) b[k] = b[m[1]]; } // mirror confirm→base
  return b;
}

// produce the scenario spread for one resource
export function generateScenarios(resource, { random = 4 } = {}) {
  const p = resource.path, fields = resource.fields || [];
  const scenarios = [];
  const enumF = fields.filter((f) => f.enum?.length);
  const numF = fields.filter(isNum);

  // 1. SENTINEL — distinctive values to reveal ignored-input / forced-default / server-set. Keep numerics
  // at their VALID sample values (a huge sentinel would trip a cap → 422 before anything is learned);
  // strings are already distinctive via freshValid; inject a client id + a non-default enum value.
  {
    const b = freshValid(resource);
    b.id = 987654; // client-supplied id → if ignored, divergence
    for (const f of fields) if (f.enum) b[f.name] = f.enum[f.enum.length - 1]; // send a non-initial enum → detect forced/ignored
    scenarios.push({ family: "sentinel", steps: [{ method: "POST", path: p, body: b }] });
  }
  // 2. TRANSFORM — mixed-case / spaced values for EVERY string field → reveals normalization AND makes a
  // cross-field string transform (slug=slugify(name)) DISTINGUISHABLE from echo (slug-safe inputs can't).
  for (let k = 0; k < 4; k++) {
    const b = freshValid(resource);
    for (const f of fields) {
      if (isEmail(f)) b[f.name] = `MiXeD${++SEQ}@ExAmple.CO`;
      // mixed-case + VARYING word-count (k+1 words) → reveals slugify AND wordcount/length metrics
      else if (!f.enum && !isNum(f) && typeof b[f.name] === "string" && !/password|passwd|secret|token|confirm/i.test(f.name)) b[f.name] = [`MiXeD${++SEQ}`, ...Array.from({ length: k }, (_, w) => `w${w}`)].join(" ");
    }
    scenarios.push({ family: "transform", steps: [{ method: "POST", path: p, body: b }] });
  }
  // 3. DUPLICATE — same body twice → reveals uniqueness (which field: narrowed later by the miner)
  {
    const b = freshValid(resource);
    scenarios.push({ family: "duplicate", steps: [{ method: "POST", path: p, body: b }, { method: "POST", path: p, body: { ...b } }] });
  }
  // 4. BOUNDARY — a large value per numeric field → reveals a numeric cap (exact value via binary search)
  for (const f of numF) {
    const hi = freshValid(resource); hi[f.name] = 1e9;
    scenarios.push({ family: "boundary", target: f.name, steps: [{ method: "POST", path: p, body: hi }] });
    const lo = freshValid(resource); lo[f.name] = -1e6;
    scenarios.push({ family: "boundary", target: f.name, steps: [{ method: "POST", path: p, body: lo }] });
  }
  // 4b. STRING BOUNDARY — an over-long value per string field → reveals a maxLength cap (exact via binary search)
  // a DATE-shaped field is not free text — mangling it with garbage (length/pattern/search probes) both tests
  // nothing real AND corrupts cross-field DATE-ordering rules (deliverBy>shipDate flips on the random token) →
  // exclude it from all string-mangling families, exactly as freshValid keeps date-shaped values intact.
  const isDateStr = (f) => /^\d{4}-\d\d-\d\d/.test(String((resource.validSample || {})[f.name] ?? ""));
  const strBoundF = fields.filter((f) => !f.enum && !isNum(f) && !isEmail(f) && !isDateStr(f) && !/password|passwd|secret|token|confirm/i.test(f.name) && typeof (resource.validSample || {})[f.name] === "string");
  for (const f of strBoundF) {
    const b = freshValid(resource); b[f.name] = freshTok() + "x".repeat(3000); // UNIQUE long value (a fixed one collides on a unique field across runs)
    scenarios.push({ family: "boundary-str", target: f.name, steps: [{ method: "POST", path: p, body: b }] });
  }
  // 4c. INVALID — deliberately VIOLATE likely lower/format constraints (never sent otherwise) so min-length
  // and pattern rules FIRE instead of being silently satisfied. Includes secrets (min-length lives there).
  const strAllF = fields.filter((f) => !f.enum && !isNum(f) && f.type !== "email" && !/email/i.test(f.name) && !isDateStr(f) && typeof (resource.validSample || {})[f.name] === "string");
  for (const f of strAllF) {
    const short = freshValid(resource); short[f.name] = freshTok().slice(-2); // ~2 chars → min-length (unique so a unique field doesn't collide)
    scenarios.push({ family: "invalid", target: f.name, kind: "short", steps: [{ method: "POST", path: p, body: short }] });
    const garble = freshValid(resource); garble[f.name] = "z9 #!" + freshTok().slice(-3); // malformed → pattern (unique)
    scenarios.push({ family: "invalid", target: f.name, kind: "garble", steps: [{ method: "POST", path: p, body: garble }] });
  }
  // 4c2. ENUM-INPUT — send an OUT-OF-ENUM value per enum field to reveal how the server handles it: reject
  // (422), coerce to a default, or case-normalize (Active→active). QUARANTINED (family "enum-input") from
  // general classification so a "GOLD"→"bronze" coercion row can't pollute the enum field's per-field stats.
  for (const ef of enumF) { const up = String(ef.enum[0]).toUpperCase(); const inv = up !== String(ef.enum[0]) ? up : `${ef.enum[0]}_x`; const b = freshValid(resource); b[ef.name] = inv; scenarios.push({ family: "enum-input", target: ef.name, steps: [{ method: "POST", path: p, body: b }] }); }
  // 4d. WHITESPACE — padded + internal-spaced values so trim / collapse-whitespace normalizations FIRE
  // (freshValid never adds whitespace, so these self-transforms are otherwise never triggered).
  for (const f of strAllF) {
    const pad = freshValid(resource); pad[f.name] = "  " + String(pad[f.name]) + "  "; scenarios.push({ family: "whitespace", target: f.name, steps: [{ method: "POST", path: p, body: pad }] });
    const mid = freshValid(resource); const v = String(mid[f.name]); mid[f.name] = v.slice(0, 2) + "   " + v.slice(2); scenarios.push({ family: "whitespace", target: f.name, steps: [{ method: "POST", path: p, body: mid }] });
  }
  // 4e. NORMALIZE — DUPLICATE-item arrays fire array DEDUP, a behavior freshValid never triggers (it sends
  // distinct items). QUARANTINED from general per-field mining in invariants.js; used for dedicated dedup
  // mining, and surfaces (via the reconverge diff) when a target dedups but the model doesn't.
  // NOTE: empty-string "" / whitespace-only probes were tried here and REVERTED — a falsy "" collides with
  // the ubiquitous x||default idiom + empty-string validation across nearly every string oracle, breaking
  // ~35 previously-green oracles (same class as the reverted enum-case probe). empty→null and trim-then-
  // require are therefore documented honest-tail (invisible unless the triggering "" is sent), not recovered.
  for (const f of fields.filter((x) => /array/.test(String(x.type || "")))) {
    const samp = (resource.validSample || {})[f.name], numArr = Array.isArray(samp) && samp.length && typeof samp[0] === "number";
    const dup = freshValid(resource); dup[f.name] = numArr ? [1, 1, 2] : ["a", "a", "b"]; scenarios.push({ family: "normalize", target: f.name, kind: "dup", steps: [{ method: "POST", path: p, body: dup }] });
  }
  // 5. UPDATE-READ — create → update each enum state → read back → reveals ignored-on-update / transitions
  for (const f of enumF) for (const to of f.enum) {
    const b = freshValid(resource);
    scenarios.push({ family: "update-read", target: f.name, to, steps: [
      { method: "POST", path: p, body: b }, { method: "PUT", path: `${p}/{id}`, body: { [f.name]: to } }, { method: "GET", path: `${p}/{id}` },
    ] });
  }
  // 5b. UPDATE — create → PUT a DISTINCT new value into each settable non-enum field → read back. Reveals
  // PUT-side field rules a POST-only classification can't see: immutable-after-create (change ignored),
  // re-derived-on-update, ignored-on-update. Every difference rides the readback diff (honesty floor).
  const updF = fields.filter((f) => !f.enum && !isEmail(f) && (resource.validSample || {})[f.name] != null && !/password|passwd|secret|token|confirm/i.test(f.name));
  for (const uf of updF) {
    const a = freshValid(resource), b = freshValid(resource);
    const newVal = isNum(uf) ? (Number(a[uf.name]) || 0) + 7 : b[uf.name]; // freshValid keeps numerics at the sample → force a DISTINCT numeric so numeric PUT rules (frozen/immutable) are exercised
    if (String(a[uf.name]) === String(newVal)) continue;
    scenarios.push({ family: "update", target: uf.name, steps: [
      { method: "POST", path: p, body: a }, { method: "PUT", path: `${p}/{id}`, body: { [uf.name]: newVal } }, { method: "GET", path: `${p}/{id}` },
    ] });
  }
  // 6. DELETE — create → delete → READ BACK the record. The readback reveals SOFT delete (record persists,
  // GET still 200 — often with a deleted:true marker) vs hard delete (404); without it they're indistinguishable.
  {
    const b = freshValid(resource);
    scenarios.push({ family: "delete", steps: [{ method: "POST", path: p, body: b }, { method: "DELETE", path: `${p}/{id}` }, { method: "GET", path: `${p}/{id}` }] });
  }
  // 6b. DELETE-GUARDED — create → move OFF the initial state → delete → reveals a state-guarded delete
  for (const f of enumF.slice(0, 1)) {
    const b = freshValid(resource);
    scenarios.push({ family: "delete-guarded", target: f.name, to: f.enum[1], steps: [
      { method: "POST", path: p, body: b }, { method: "PUT", path: `${p}/{id}`, body: { [f.name]: f.enum[1] } }, { method: "DELETE", path: `${p}/{id}` },
    ] });
  }
  // 7b. CONDITIONAL — COMBINATORIAL coverage a single-field prober can't reach: each enum value ×
  // omitting each optional field. A field required only under one enum value → a cross-field rule.
  const optionalF = fields.filter((f) => !f.required && !f.enum && !isEmail(f) && (resource.validSample || {})[f.name] != null);
  for (const ef of enumF) for (const v of ef.enum) for (const of of optionalF) {
    const b = freshValid(resource); b[ef.name] = v; delete b[of.name];
    scenarios.push({ family: "conditional", cond: { enumField: ef.name, enumValue: v, omitted: of.name }, steps: [{ method: "POST", path: p, body: b }] });
  }
  // 6c. CROSS-FIELD — perturb a comparable PAIR (numeric or ISO-date) to violate a possible ordering:
  // SWAP the two values (breaks the sample's order) and set them EQUAL (tests strict-vs-nonstrict).
  const cmpF = fields.filter((f) => isNum(f) || (typeof (resource.validSample || {})[f.name] === "string" && /^\d{4}-\d\d-\d\d/.test((resource.validSample || {})[f.name]))).map((f) => f.name);
  for (let i = 0; i < cmpF.length; i++) for (let j = 0; j < cmpF.length; j++) {
    if (i >= j) continue; const a = cmpF[i], b = cmpF[j], va = (resource.validSample || {})[a], vb = (resource.validSample || {})[b];
    if (va == null || vb == null || String(va) === String(vb)) continue;
    const sw = freshValid(resource); sw[a] = vb; sw[b] = va; scenarios.push({ family: "cross", pair: [a, b], mode: "swap", steps: [{ method: "POST", path: p, body: sw }] });
    const eq = freshValid(resource); eq[a] = va; eq[b] = va; scenarios.push({ family: "cross", pair: [a, b], mode: "equal", steps: [{ method: "POST", path: p, body: eq }] });
  }
  // 7a. SWEEP — densely sweep EACH numeric field across its range (dense <10 for low thresholds like
  // ≤5, plus spanning to 90 for mid tiers/caps like 50). Pins piecewise thresholds + cap values that a
  // sparse random sample mis-estimates. Others stay at the sample value (a held-constant field can't
  // fool a product formula, since it fits across the independently-varied random rows too).
  const SWEEP = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 20, 35, 55, 90]; // include 0 — a common sentinel (0→unlimited, 0→default) the sweep otherwise never sends
  for (const f of numF) for (const v of SWEEP) { const b = freshValid(resource); b[f.name] = v; scenarios.push({ family: "sweep", target: f.name, steps: [{ method: "POST", path: p, body: b }] }); }
  // 7a2. PRECISION — high-precision fractional values per numeric field reveal store-side rounding /
  // quantization (weight=round2(input)) that integer/2dp probes never trigger (mirror of negative-probing).
  const PREC = [3.14159, 2.71828, 1.41421];
  for (const f of numF) for (const v of PREC) { const b = freshValid(resource); b[f.name] = v; scenarios.push({ family: "precision", target: f.name, steps: [{ method: "POST", path: p, body: b }] }); }
  // 7b. RANDOM — INDEPENDENT variation (distinct per field, so a fit can't be faked by q==p) for formulas.
  const MAGS = [3, 7, 12, 18, 25, 40, 55, 66, 80, 2, 9, 33, 45, 72];
  const boolF = fields.filter((f) => f.type === "boolean" || /boolean|bool/.test(String(f.type || "")));
  const arrF = fields.filter((f) => /array/.test(String(f.type || "")));
  for (let i = 0; i < random; i++) {
    const b = freshValid(resource);
    numF.forEach((f, j) => { b[f.name] = MAGS[(i * 3 + j * 7 + 1) % MAGS.length]; });
    boolF.forEach((f, j) => { b[f.name] = ((i >> j) & 1) === 0; }); // VARY booleans via INDEPENDENT per-field bits (not (i+j)%2, which makes two bools perfectly ANTI-correlated → a field like disabled=!enabled coincidentally always equals its own sent value → looks honored). Independent bits produce all combos so a bool derived from another bool gets contradicting rows → surfaces/recovers instead of false-greening.
    arrF.forEach((f) => { const samp = (resource.validSample || {})[f.name], numArr = Array.isArray(samp) && samp.length && typeof samp[0] === "number", len = (i % 4) + 1; b[f.name] = numArr ? Array.from({ length: len }, (_, k) => i + k + 1) : Array.from({ length: len }, (_, k) => ["a", "b", "c", "d"][(i + k) % 4]); }); // VARY arrays (length+content) → array-sum/count computeds fit (else the array stays at its sample)
    scenarios.push({ family: "random", steps: [{ method: "POST", path: p, body: b }] });
  }
  // 7c. OMIT — POST omitting EACH settable field alone → observe its default. A default that COPIES another
  // field (displayName ← username) is invisible while the field is always sent; omitting it reveals the copy.
  const settableF = fields.filter((f) => !f.required && !isEmail(f) && (resource.validSample || {})[f.name] != null && !/password|passwd|secret|token|confirm/i.test(f.name)); // optional only — a required field errors on omission (no default to observe)
  for (const om of settableF) for (let k = 0; k < 2; k++) { const b = freshValid(resource); delete b[om.name]; scenarios.push({ family: "omit", target: om.name, steps: [{ method: "POST", path: p, body: b }] }); } // ≥2 omissions so a constant default (§2) and a field-referencing default (§1c) both have evidence
  // 8. LIST-QUERY — probe the COLLECTION as a first-class thing. Seed several records, then GET the list
  // with convention query params. Every GET runs back-to-back on the SAME store state (no creates between),
  // so the target's baseline list vs each param'd list is a CONTROLLED comparison → pagination/offset/sort/
  // filter (mined from the target traces). Diffing target-vs-model LISTS surfaces any the model can't yet
  // reproduce (kills the pagination false-green; a miss shows as a list divergence, never rule=0).
  {
    const LIMITP = ["limit", "per_page", "perPage", "page_size", "pageSize", "size", "top", "count"];
    const strQF = fields.filter((f) => !f.enum && !isNum(f) && !isEmail(f) && !isDateStr(f) && !/password|passwd|secret|token|confirm/i.test(f.name) && typeof (resource.validSample || {})[f.name] === "string");
    const seeds = [];
    for (let k = 0; k < 5; k++) { const b = freshValid(resource); enumF.forEach((f) => { b[f.name] = f.enum[k % f.enum.length]; }); seeds.push({ method: "POST", path: p, body: b }); } // vary enums so a filter yields a real subset
    // SEARCH sentinels — plant 2 records whose first string field shares a token but is NOT equal to it, so a
    // substring match yields a subset of records that CONTAIN (≠ equal) the token → distinguishes search from filter.
    const searchField = strQF[0]?.name, SEARCHTOK = `qz${freshTok()}`;
    if (searchField) for (const suf of ["-a", "-b"]) { const b = freshValid(resource); b[searchField] = SEARCHTOK + suf; seeds.push({ method: "POST", path: p, body: b }); }
    const sortField = (numF[0] || strQF[0])?.name;
    const gets = [{ method: "GET", path: p, q: { kind: "baseline" } }];
    for (const q of LIMITP) gets.push({ method: "GET", path: `${p}?${q}=2`, q: { kind: "limit", param: q, value: 2 } });
    for (const q of LIMITP) gets.push({ method: "GET", path: `${p}?${q}=100000`, q: { kind: "limit-big", param: q } });          // L: baseline < big ⇒ a default page size
    for (const q of ["offset", "skip", "start"]) gets.push({ method: "GET", path: `${p}?${q}=2`, q: { kind: "offset", param: q, value: 2 } });
    if (sortField) for (const q of ["sort", "sort_by", "sortBy", "order_by", "orderBy"]) gets.push({ method: "GET", path: `${p}?${q}=${encodeURIComponent(sortField)}`, q: { kind: "sort", param: q, field: sortField } });
    if (sortField) for (const op of ["order", "dir", "direction"]) gets.push({ method: "GET", path: `${p}?sort=${encodeURIComponent(sortField)}&${op}=desc`, q: { kind: "sort-desc", param: "sort", orderParam: op, field: sortField } }); // desc via order param
    { const sf = [...numF.map((f) => f.name), ...strQF.map((f) => f.name)]; if (sf.length >= 2) gets.push({ method: "GET", path: `${p}?sort=${encodeURIComponent(sf[0])},${encodeURIComponent(sf[1])}`, q: { kind: "sort-multi", param: "sort", fields: [sf[0], sf[1]] } }); } // multi-field sort
    for (const ef of enumF) { const v = ef.enum[0]; gets.push({ method: "GET", path: `${p}?${ef.name}=${encodeURIComponent(v)}`, q: { kind: "filter", param: ef.name, field: ef.name, value: String(v) } }); }
    for (const f of strQF) { const v = seeds[0].body[f.name]; if (v != null) gets.push({ method: "GET", path: `${p}?${f.name}=${encodeURIComponent(v)}`, q: { kind: "filter", param: f.name, field: f.name, value: String(v) } }); } // M: filter on a non-enum field (observed value)
    if (searchField) for (const q of ["q", "search", "query", "term"]) gets.push({ method: "GET", path: `${p}?${q}=${encodeURIComponent(SEARCHTOK)}`, q: { kind: "search", param: q, field: searchField, value: SEARCHTOK } }); // M: substring search
    for (const q of ["page", "pageNumber", "page_number", "p"]) { gets.push({ method: "GET", path: `${p}?${q}=1`, q: { kind: "page", param: q, page: 1 } }); gets.push({ method: "GET", path: `${p}?${q}=2`, q: { kind: "page", param: q, page: 2 } }); } // page-NUMBER pagination (distinct from offset)
    for (const q of ["cursor", "after", "since_id", "starting_after", "after_id", "sinceId"]) gets.push({ method: "GET", path: `${p}?${q}=2`, q: { kind: "cursor", param: q, value: 2 } }); // id-keyset cursor (records after id N)
    for (const nf of numF) { const F = nf.name, mid = Number.isFinite(Number((resource.validSample || {})[F])) ? Number((resource.validSample || {})[F]) : 40, cap = F[0].toUpperCase() + F.slice(1); // RANGE filter (?minF/?maxF)
      for (const [minp, maxp] of [[`min${cap}`, `max${cap}`], [`${F}_min`, `${F}_max`], [`${F}_gte`, `${F}_lte`]]) { gets.push({ method: "GET", path: `${p}?${minp}=${mid}`, q: { kind: "range-min", field: F, minParam: minp, maxParam: maxp, value: mid } }); gets.push({ method: "GET", path: `${p}?${maxp}=${mid}`, q: { kind: "range-max", field: F, minParam: minp, maxParam: maxp, value: mid } }); }
    }
    for (const ef of enumF) if (ef.enum.length >= 2) gets.push({ method: "GET", path: `${p}?${ef.name}=${encodeURIComponent(ef.enum[0])},${encodeURIComponent(ef.enum[1])}`, q: { kind: "in", param: ef.name, field: ef.name, values: [String(ef.enum[0]), String(ef.enum[1])] } }); // multi-value IN filter (?field=a,b)
    // FILTER OPERATORS — the query vocabulary beyond equality: gt/lt (numeric), prefix/case-insensitive (string),
    // not-equal, and equality on a BOOLEAN field (the plain filter probe only tries enum fields).
    const boolF = fields.filter((f) => f.type === "boolean" || /bool/.test(String(f.type || "")));
    for (const nf of numF) { const F = nf.name, mid = Number.isFinite(Number((resource.validSample || {})[F])) ? Number((resource.validSample || {})[F]) : 40;
      gets.push({ method: "GET", path: `${p}?${F}_gt=${mid}`, q: { kind: "fop", op: "gt", field: F, param: `${F}_gt`, value: mid } });
      gets.push({ method: "GET", path: `${p}?${F}_lt=${mid}`, q: { kind: "fop", op: "lt", field: F, param: `${F}_lt`, value: mid } });
    }
    for (const f of strQF) { const v = seeds[0].body[f.name]; if (v == null) continue; const pre = String(v).slice(0, 2);
      gets.push({ method: "GET", path: `${p}?${f.name}_prefix=${encodeURIComponent(pre)}`, q: { kind: "fop", op: "prefix", field: f.name, param: `${f.name}_prefix`, value: pre } });
      gets.push({ method: "GET", path: `${p}?${f.name}=${encodeURIComponent(String(v).toUpperCase())}`, q: { kind: "fop", op: "ci-eq", field: f.name, param: f.name, value: String(v) } });
      gets.push({ method: "GET", path: `${p}?${f.name}_ne=${encodeURIComponent(v)}`, q: { kind: "fop", op: "ne", field: f.name, param: `${f.name}_ne`, value: String(v) } });
    }
    for (const bf of boolF) gets.push({ method: "GET", path: `${p}?${bf.name}=true`, q: { kind: "fop", op: "eq", field: bf.name, param: bf.name, value: "true" } });
    for (const ef of enumF) gets.push({ method: "GET", path: `${p}?${ef.name}_ne=${encodeURIComponent(ef.enum[0])}`, q: { kind: "fop", op: "ne", field: ef.name, param: `${ef.name}_ne`, value: String(ef.enum[0]) } });
    scenarios.push({ family: "list-query", steps: [...seeds, ...gets] });
  }
  return scenarios;
}
