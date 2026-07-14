// DIFFERENTIAL HARNESS (discovery spine). Fire the same scenario at the LIVE TARGET and a shadow MODEL;
// every response mismatch is an objectively-real divergence (the target IS the oracle — no answer key).
// The seed model is a naive ECHO store: it stores exactly what you POST. So wherever the target's
// response differs from what was sent (or from the echo), the target applied HIDDEN logic — that
// divergence is the discovery signal the miner then explains.

const ENVELOPE = ["data", "record", "result", "item"];
const unwrap = (b) => { if (!b || typeof b !== "object" || Array.isArray(b)) return b; for (const k of ENVELOPE) if (b[k] && typeof b[k] === "object") return b[k]; return b; };
const idOf = (r) => { if (!r || typeof r !== "object") return null; for (const k of ["id", "_id", "uuid", "pk"]) if (r[k] != null) return r[k]; return null; };
// a collection GET's list payload, wherever it lives: a bare array, OR the SOLE array-valued property of an
// object whose OTHER props are all scalar meta (total/count/page) — so {items:[...],total}, {results:[...]},
// {data:{items:[...]}} (one level nested) are all seen as lists. Key-name-agnostic: the "one array + only
// scalar siblings" SHAPE is the signal. Only applied to list GETs (a record with an array FIELD is not a list).
const isScalar = (v) => v == null || typeof v !== "object";
export function listOf(body) {
  if (Array.isArray(body)) return body;
  if (!body || typeof body !== "object") return null;
  const keys = Object.keys(body), arrKeys = keys.filter((k) => Array.isArray(body[k]));
  if (arrKeys.length === 1 && keys.every((k) => k === arrKeys[0] || isScalar(body[k]))) return body[arrKeys[0]];
  if (arrKeys.length === 0) { const objKeys = keys.filter((k) => body[k] && typeof body[k] === "object"); if (objKeys.length === 1 && keys.every((k) => k === objKeys[0] || isScalar(body[k]))) return listOf(body[objKeys[0]]); } // one level of nesting
  return null;
}
// is a step a COLLECTION GET (list), not an item GET? (pathname before ? has exactly one segment)
export const isListGet = (step) => step.method === "GET" && step.path.split("?")[0].replace(/^\//, "").split("/").filter(Boolean).length === 1;
// a field a clone can't reproduce by nature (counter id, clock timestamp) — stripped before comparing LIST
// membership so target-vs-model list diffs reflect real content/count differences, not id/time noise.
const NDF = /^(id|_id|uuid|guid|pk)$|(_at$|^created|^updated|^modified|timestamp)/i;
const stripND = (r) => { if (!r || typeof r !== "object" || Array.isArray(r)) return r; const o = {}; for (const k of Object.keys(r)) if (!NDF.test(k)) o[k] = r[k]; return o; };
// two lists equal as a MULTISET after stripping nondeterministic fields (order-insensitive so a default
// sort order isn't a false divergence; sort is checked separately, by param, in the miner). valEq gives
// float tolerance + deep compare.
function listMembersEqual(A, B) {
  if (A.length !== B.length) return false;
  const b = B.map(stripND), used = new Array(b.length).fill(false);
  for (const ra of A.map(stripND)) { let f = -1; for (let i = 0; i < b.length; i++) if (!used[i] && valEq(ra, b[i])) { f = i; break; } if (f < 0) return false; used[f] = true; }
  return true;
}
// two stored values are equal — numbers within a float epsilon (16.2 vs 16.200000000000003 is NOT a gap)
const valEq = (a, b) => {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
  if (a && b && typeof a === "object" && typeof b === "object") { // DEEP-compare nested objects/arrays (stringify hid every nested-field change)
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => valEq(x, b[i]));
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => k in b && valEq(a[k], b[k]));
  }
  return String(a) === String(b);
};

// a RESPONDER is async ({method, path, body}) => { status, body }. Two implementations:
export function httpResponder(base) {
  return async ({ method, path, body }) => {
    try { const r = await fetch(base + path, { method, headers: { "content-type": "application/json" }, body: body !== undefined ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => null), headers: Object.fromEntries(r.headers) }; }
    catch (e) { return { status: 0, body: null }; }
  };
}
// naive echo model — the "observed shape" seed: stores POSTed bodies verbatim, assigns an id only if none sent.
export function echoModel() {
  const store = new Map(); let seq = 0;
  return async ({ method, path, body }) => {
    const m = path.split("?")[0].match(/^\/([^/]+)(?:\/(.+))?$/); if (!m) return { status: 404, body: null }; // naive seed ignores query params → target's pagination shows as a divergence
    const coll = m[1], id = m[2] != null ? decodeURIComponent(m[2]) : null;
    const key = (i) => `${coll}/${i}`;
    if (method === "GET" && id == null) return { status: 200, body: [...store.entries()].filter(([k]) => k.startsWith(coll + "/")).map(([, v]) => v) };
    if (method === "GET") { const v = store.get(key(id)); return v ? { status: 200, body: v } : { status: 404, body: { error: "not found" } }; }
    if (method === "POST") { const rid = body?.id ?? ++seq; const rec = { ...body, id: rid }; store.set(key(rid), rec); return { status: 201, body: rec }; }
    if (method === "PUT") { const v = store.get(key(id)); if (!v) return { status: 404, body: { error: "not found" } }; const rec = { ...v, ...body, id: v.id }; store.set(key(id), rec); return { status: 200, body: rec }; }
    if (method === "DELETE") { if (!store.has(key(id))) return { status: 404, body: null }; store.delete(key(id)); return { status: 200, body: { deleted: id } }; }
    return { status: 405, body: null };
  };
}

// run a scenario (ordered steps) against one responder, threading {id} from the first create's response
export async function runScenario(responder, steps) {
  const out = []; let createdId = null;
  for (const s of steps) {
    const path = s.path.replace("{id}", createdId != null ? encodeURIComponent(createdId) : "{id}");
    const res = await responder({ method: s.method, path, body: s.body });
    if (s.method === "POST" && res.status < 300 && createdId == null) createdId = idOf(unwrap(res.body));
    const record = isListGet(s) ? (listOf(res.body) ?? unwrap(res.body)) : unwrap(res.body); // enveloped list → the array; else the record
    out.push({ step: s, status: res.status, record, raw: isListGet(s) ? res.body : undefined, headers: isListGet(s) ? res.headers : undefined, createdId }); // raw + headers kept for list metadata mining
  }
  return out;
}

// diff one step's target vs model result → typed divergences (the raw discovery signal)
// compare the two RESPONSES directly (target vs model) — the divergence IS their disagreement, not
// target-vs-input. `sent` rides along as metadata so the miner knows the input that produced it.
export function diffStep(sent, tRes, mRes) {
  // a status divergence makes the bodies incomparable (error vs success) — report it alone, skip field noise
  if (tRes.status !== mRes.status) return [{ kind: "status", op: tRes.step, sent, targetStatus: tRes.status, modelStatus: mRes.status, targetError: tRes.record?.error || tRes.record?.errors }];
  const t = tRes.record, m = mRes.record, divs = [];
  // LIST responses (collection GETs) — the whole pagination/sort/filter dimension. Skipping arrays here
  // was the pagination FALSE-GREEN: a target that returns 2 for ?limit=2 while the model returns all was
  // invisible. A length or membership difference is now a real divergence (→ ruleResidual until recovered).
  if (Array.isArray(t) && Array.isArray(m)) {
    if (t.length !== m.length) divs.push({ kind: "list-length", op: tRes.step, targetLen: t.length, modelLen: m.length });
    else if (!listMembersEqual(t, m)) divs.push({ kind: "list-members", op: tRes.step, len: t.length });
    return divs;
  }
  if (t && typeof t === "object" && !Array.isArray(t) && m && typeof m === "object" && !Array.isArray(m)) {
    for (const f of new Set([...Object.keys(t), ...Object.keys(m)])) {
      const inT = f in t, inM = f in m;
      if (inT && inM) { if (!valEq(t[f], m[f])) divs.push({ kind: "field-value", op: tRes.step, field: f, sent: sent?.[f], target: t[f], model: m[f] }); }
      else if (inT) divs.push({ kind: "field-added", op: tRes.step, field: f, sent: sent?.[f], target: t[f] });   // target has it, model doesn't → server-set/computed
      else divs.push({ kind: "field-dropped", op: tRes.step, field: f, model: m[f] });                            // model has it, target dropped → not-returned
    }
  }
  return divs;
}

// run every scenario against BOTH responders, collect divergences tagged with the metamorphic family
export async function differential(target, model, scenarios) {
  const divergences = [], traces = [];
  for (const sc of scenarios) {
    const tRun = await runScenario(target, sc.steps), mRun = await runScenario(model, sc.steps);
    for (let i = 0; i < sc.steps.length; i++) {
      const sent = sc.steps[i].body || {};
      traces.push({ family: sc.family, sent, targetStatus: tRun[i].status, targetRecord: tRun[i].record, targetRaw: tRun[i].raw, targetHeaders: tRun[i].headers, step: sc.steps[i] });
      for (const d of diffStep(sent, tRun[i], mRun[i])) divergences.push({ ...d, family: sc.family, scenarioTarget: sc.target, scenarioTo: sc.to, scenarioCond: sc.cond, scenarioKind: sc.kind, scenarioPair: sc.pair, scenarioMode: sc.mode });
    }
  }
  return { divergences, traces };
}
