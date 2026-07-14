// Grade a candidate backend's API behavior against the golden one by replaying the same probe
// plan and comparing results. Two layers:
//   - per-step: status code + response SHAPE (renderType(inferType(body)) — values like ids/
//     timestamps abstracted away, so only the contract matters).
//   - cross-step invariants inferred from the GOLDEN run (fresh id on create, read-back
//     persistence, delete→404, invalid→4xx) and re-checked on the candidate.
// Returns { score, passed, total, divergences } — the honest "how much observed backend
// behavior did the replica reproduce" number, with each gap named.

import { inferType, renderType } from "./infer.js";
import { detectComputedFields, TRANSFORMS } from "./apicoverage.js";

const shapeOf = (body) => (body === undefined || body === null ? "<<empty>>" : renderType(inferType(body)));
const byName = (results) => new Map(results.map((r) => [r.name, r]));
const find = (results, sub) => results.find((r) => r.name.includes(sub));
const maxId = (listBody) => {
  const arr = listBody && typeof listBody === "object" ? Object.values(listBody).find((v) => Array.isArray(v)) : null;
  const ids = (arr || []).map((x) => x && x.id).filter((v) => typeof v === "number");
  return ids.length ? Math.max(...ids) : -Infinity;
};

// Derive the backend behaviors the GOLDEN run exhibits, as named, re-checkable invariants.
// An invariant is OBSERVED behavior, so we only assert one when the relevant steps exist AND
// the golden itself satisfies it — e.g. a fake API (jsonplaceholder) whose writes don't
// persist will NOT get a `readback-persists` invariant, because its own read-after-create
// 404s. This keeps the grade honest: the candidate is held to what the real backend does.
export function inferInvariants(golden) {
  const create = find(golden, "create-valid");
  const candidates = [];
  if (create && create.response.status >= 200 && create.response.status < 300 && typeof create.response.body?.id === "number") {
    if (find(golden, ":list")) candidates.push({ kind: "fresh-id", desc: "create returns an id greater than any existing row" });
    if (find(golden, "read-created") && create.request?.body && typeof create.request.body === "object") {
      candidates.push({ kind: "readback-persists", desc: "fields POSTed to create are returned by read-created" });
    }
  }
  if (find(golden, "read-deleted")) candidates.push({ kind: "delete-then-notfound", desc: "a deleted entity 404s on re-read" });
  if (golden.find((r) => /invalid|bad-email|bad-status/.test(r.name))) candidates.push({ kind: "invalid-rejected", desc: "invalid input is rejected with a 4xx" });
  // server-derived fields (slug=slugify(name), …) confirmed by input→output correlation
  for (const cf of detectComputedFields(golden)) candidates.push({ kind: "computed-field", desc: `${cf.field} = ${cf.transform}(${cf.from})`, ...cf });
  // aggregate rollups: a parent field that grew by 2 after adding 2 children is count(children)
  for (const s of golden) {
    if (!s.discover || s.discover.kind !== "aggregate") continue;
    const suffix = s.name.split("agg-read2-")[1];
    const read0 = golden.find((x) => x.name.endsWith("agg-read0-" + suffix));
    const before = (read0 && read0.response.body) || {}, after = (s.response.body) || {};
    for (const k of Object.keys(after)) if (typeof after[k] === "number" && typeof before[k] === "number" && after[k] - before[k] === 2) candidates.push({ kind: "aggregate", suffix, field: k, child: s.discover.child, desc: `${k} = count(${s.discover.child})` });
  }
  // query semantics: pagination + sort (per resource) — value-level, so graded here not by shape
  for (const col of [...new Set(golden.filter((r) => /:(page-limit|sort-asc)$/.test(r.name)).map((r) => r.name.split(":")[0]))]) {
    candidates.push({ kind: "paginate", col, desc: `${col} list honors ?limit/?offset` });
    if (golden.find((r) => r.name === `${col}:sort-asc`)) candidates.push({ kind: "sort", col, field: (golden.find((r) => r.name === `${col}:sort-asc`).discover || {}).field, desc: `${col} list honors ?sort/?order` });
  }
  // keep only behaviors the golden ACTUALLY exhibits (observed, not assumed)
  return candidates.filter((inv) => checkInvariant(inv, golden) === null);
}

function checkInvariant(inv, cand) {
  const create = find(cand, "create-valid");
  const list = find(cand, ":list");
  const readCreated = find(cand, "read-created");
  const readDeleted = find(cand, "read-deleted");
  const invalid = cand.find((r) => /invalid|bad-email|bad-status/.test(r.name));
  switch (inv.kind) {
    case "fresh-id": {
      const id = create?.response.body?.id;
      return typeof id === "number" && id > maxId(list?.response.body) ? null : { kind: "fresh-id", detail: `create id ${id} not greater than existing max ${maxId(list?.response.body)}` };
    }
    case "readback-persists": {
      const sent = create?.request?.body || {};
      const got = readCreated?.response.body || {};
      for (const k of Object.keys(sent)) {
        if (got[k] !== sent[k]) return { kind: "readback-persists", detail: `field ${k}: sent ${JSON.stringify(sent[k])}, read back ${JSON.stringify(got[k])}` };
      }
      return null;
    }
    case "delete-then-notfound":
      return readDeleted?.response.status === 404 ? null : { kind: "delete-then-notfound", detail: `read-deleted status ${readDeleted?.response.status}` };
    case "invalid-rejected":
      return invalid && invalid.response.status >= 400 && invalid.response.status < 500 ? null : { kind: "invalid-rejected", detail: `invalid-create status ${invalid?.response.status}` };
    case "computed-field": {
      // the candidate's creates must derive the field the same way (out[field] == transform(in[from]))
      const tfn = TRANSFORMS[inv.transform];
      const creates = cand.filter((r) => /create-valid|discover-unique-seed|discover-computed/.test(r.name) && r.response.status >= 200 && r.response.status < 300 && r.request?.body && r.response.body);
      for (const c of creates) {
        const want = c.request.body[inv.from] !== undefined ? String(tfn(c.request.body[inv.from])) : undefined;
        if (want !== undefined && String(c.response.body[inv.field]) !== want) return { kind: "computed-field", detail: `${inv.field}: want ${inv.transform}(${inv.from})=${want}, got ${c.response.body[inv.field]}` };
      }
      return null;
    }
    case "paginate": {
      const arrOf = (b) => (b && typeof b === "object" ? Object.values(b).find(Array.isArray) || [] : []);
      const listS = cand.find((r) => r.name === `${inv.col}:list`), pl = cand.find((r) => r.name === `${inv.col}:page-limit`);
      const full = arrOf(listS?.response.body).length, paged = arrOf(pl?.response.body).length;
      return full > 2 && paged <= 2 && paged < full ? null : { kind: "paginate", detail: `${inv.col} ?limit=2 returned ${paged} of ${full} (pagination not honored)` };
    }
    case "sort": {
      const arrOf = (b) => (b && typeof b === "object" ? Object.values(b).find(Array.isArray) || [] : []);
      const f = inv.field;
      const a = arrOf(cand.find((r) => r.name === `${inv.col}:sort-asc`)?.response.body), d = arrOf(cand.find((r) => r.name === `${inv.col}:sort-desc`)?.response.body);
      const ordered = (arr, dir) => arr.every((x, i) => i === 0 || (dir === "asc" ? x[f] >= arr[i - 1][f] : x[f] <= arr[i - 1][f]));
      return a.length > 1 && ordered(a, "asc") && ordered(d, "desc") && String(a[0]?.[f]) !== String(d[0]?.[f]) ? null : { kind: "sort", detail: `${inv.col} not ordered by ${f} (sort not honored)` };
    }
    case "aggregate": {
      const b = (cand.find((r) => r.name.endsWith("agg-read0-" + inv.suffix))?.response.body) || {}, a = (cand.find((r) => r.name.endsWith("agg-read2-" + inv.suffix))?.response.body) || {};
      return a[inv.field] - b[inv.field] === 2 ? null : { kind: "aggregate", detail: `${inv.field} grew by ${a[inv.field] - b[inv.field]} not 2 after adding 2 ${inv.child}` };
    }
    default:
      return null;
  }
}

export function gradeApiResponses(golden, candidate) {
  const cand = byName(candidate);
  const divergences = [];
  let checks = 0;
  let passed = 0;

  // per-step: status + shape
  for (const g of golden) {
    const c = cand.get(g.name);
    if (!c) {
      checks += 1;
      divergences.push({ step: g.name, kind: "missing", detail: "candidate never made this call" });
      continue;
    }
    checks += 2;
    if (c.response.status === g.response.status) passed += 1;
    else divergences.push({ step: g.name, kind: "status", golden: g.response.status, candidate: c.response.status });
    const gs = shapeOf(g.response.body);
    const cs = shapeOf(c.response.body);
    if (gs === cs) passed += 1;
    else divergences.push({ step: g.name, kind: "shape", golden: gs, candidate: cs });
  }

  // cross-step invariants
  for (const inv of inferInvariants(golden)) {
    checks += 1;
    const fail = checkInvariant(inv, candidate);
    if (!fail) passed += 1;
    else divergences.push({ step: "<invariant>", ...fail });
  }

  return { score: checks ? Math.round((passed / checks) * 1000) / 1000 : 1, passed, total: checks, divergences };
}
