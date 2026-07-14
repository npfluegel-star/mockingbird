// AUTOMATA LEARNER — the sequential dimension single-request probing can't reach. Actively learns the
// COMPLETE reachable transition graph of an enum state field: BFS from the initial state, and at each
// reachable state probe every candidate target (drive there via a known-legal path, attempt the edge,
// record accept/reject). Recovers the whole Mealy lifecycle, not just one illegal edge. Reuses the
// old prober's driveTo idea but learns the graph instead of assuming enum order.
import { freshValid } from "./generate.js";

const idOf = (rec) => rec?.id ?? rec?._id ?? rec?.uuid ?? rec?.pk;
const rec = (r) => (r?.body?.data ?? r?.body);

export async function learnTransitions(responder, resource, field) {
  const states = (resource.fields || []).find((f) => f.name === field)?.enum || [];
  if (states.length < 2) return null;
  const p = resource.path;
  const create = async () => { const r = await responder({ method: "POST", path: p, body: freshValid(resource) }); return r.status < 300 ? rec(r) : null; };
  // full-record PUT — many APIs full-replace (reject a partial {status} body), so GET current + merge
  const fullPut = async (id, to) => { const cur = rec(await responder({ method: "GET", path: `${p}/${encodeURIComponent(id)}` })) || {}; return responder({ method: "PUT", path: `${p}/${encodeURIComponent(id)}`, body: { ...cur, [field]: to } }); };
  const initialRec = await create(); if (!initialRec) return null;
  const initial = initialRec[field];
  const allowed = {}; // from -> [to] (learned legal edges)

  // path from `initial` to `state` over the edges learned so far (BFS)
  const pathTo = (state) => {
    if (state === initial) return [];
    const q = [[initial, []]], seen = new Set([initial]);
    while (q.length) { const [s, path] = q.shift(); for (const to of allowed[s] || []) { if (seen.has(to)) continue; const np = [...path, to]; if (to === state) return np; seen.add(to); q.push([to, np]); } }
    return null;
  };
  const driveByPath = async (id, path) => { for (const to of path) { const r = await fullPut(id, to); if (r.status >= 300) return false; } return true; };

  // BFS reachability: expand states in the order they become reachable
  const reachable = [initial], expanded = new Set();
  while (reachable.length) {
    const from = reachable.shift(); if (expanded.has(from)) continue; expanded.add(from); allowed[from] ||= [];
    for (const to of states) {
      if (to === from) continue;
      const r0 = await create(); const id = idOf(r0); if (id == null) continue;
      const path = pathTo(from); if (path == null || !(await driveByPath(id, path))) continue; // couldn't reach `from`
      const put = await fullPut(id, to);
      if (put.status < 300 && rec(put)?.[field] === to) { if (!allowed[from].includes(to)) allowed[from].push(to); if (!expanded.has(to) && !reachable.includes(to)) reachable.push(to); }
    }
  }
  const terminal = states.filter((s) => expanded.has(s) && (allowed[s] || []).length === 0);
  if (Object.values(allowed).every((a) => a.length === 0)) return null; // no legal transitions found → no PUT lifecycle to model
  return { field, initial, allowed, terminal, states };
}

// CONFORMANCE (#2). States here are OBSERVABLE (status is returned), so the visible-state machine can be
// checked exhaustively rather than needing full L*/W-method. Two guarantees: (1) DETERMINISM under varied
// data — the same (visible-state, input) probed with different record data; an inconsistent verdict means
// legality depends on MORE than the visible state (a hidden guard / data guard), which we surface; (2) a
// RANDOM-WALK conformance test (the equivalence-query approximation) — the hypothesis's predicted verdict
// vs the target's actual verdict at each step; zero counterexamples over N×D sequences bounds completeness.
export async function conformanceCheck(responder, resource, field, machine, { trials = 4, walks = 24, depth = 6 } = {}) {
  const { allowed, initial, states } = machine, p = resource.path;
  const numF = (resource.fields || []).filter((f) => /number|int|float|decimal/.test(String(f.type || ""))).map((f) => f.name);
  const create = async (ov = {}) => { const r = await responder({ method: "POST", path: p, body: { ...freshValid(resource), ...ov } }); return r.status < 300 ? rec(r) : null; };
  const fullPut = async (id, to) => { const cur = rec(await responder({ method: "GET", path: `${p}/${encodeURIComponent(id)}` })) || {}; return responder({ method: "PUT", path: `${p}/${encodeURIComponent(id)}`, body: { ...cur, [field]: to } }); };
  const pathTo = (state) => { if (state === initial) return []; const q = [[initial, []]], seen = new Set([initial]); while (q.length) { const [s, pa] = q.shift(); for (const to of allowed[s] || []) { if (seen.has(to)) continue; const np = [...pa, to]; if (to === state) return np; seen.add(to); q.push([to, np]); } } return null; };
  const drive = async (id, target) => { const pa = pathTo(target); if (pa == null) return false; for (const to of pa) { const r = await fullPut(id, to); if (r.status >= 300) return false; } return true; };
  const predicts = (from, to) => from === to || (allowed[from] || []).includes(to);

  const nondeterministic = [];
  for (const from of Object.keys(allowed)) for (const to of states) {
    if (to === from) continue;
    const obs = [];
    for (let i = 0; i < trials; i++) { const ov = Object.fromEntries(numF.map((n) => [n, 1 + i * 3])); const r0 = await create(ov); const id = idOf(r0); if (id == null) continue; if (!(await drive(id, from))) continue; const put = await fullPut(id, to); obs.push({ accepted: put.status < 300, data: ov }); }
    if (obs.length >= 2 && new Set(obs.map((o) => o.accepted)).size > 1) {
      const guard = numF.find((n) => { const acc = obs.filter((o) => o.accepted).map((o) => o.data[n]), rej = obs.filter((o) => !o.accepted).map((o) => o.data[n]); return acc.length && rej.length && Math.max(...rej) < Math.min(...acc); });
      nondeterministic.push({ from, to, dataGuard: guard || null });
    }
  }
  let counterexamples = 0;
  for (let w = 0; w < walks; w++) {
    const r0 = await create(); let id = idOf(r0); if (id == null) continue; let cur = r0[field] ?? initial;
    for (let d = 0; d < depth; d++) { const to = states[(w * 3 + d * 5 + 1) % states.length]; const put = await fullPut(id, to); const accepted = put.status < 300; if (!nondeterministic.some((n) => n.from === cur && n.to === to) && accepted !== predicts(cur, to)) counterexamples++; if (accepted) cur = rec(put)?.[field] ?? to; }
  }
  const deterministic = nondeterministic.length === 0;
  return {
    visibleStates: states.length, deterministic, nondeterministic, counterexamples, sequencesTested: walks * depth,
    completeness: deterministic && counterexamples === 0
      ? `COMPLETE over ${states.length} observable states; deterministic; 0 counterexamples in ${walks}×${depth} sequences`
      : nondeterministic.length ? `HIDDEN GUARD on ${nondeterministic.map((n) => `${n.from}→${n.to}${n.dataGuard ? ` (guarded by ${n.dataGuard})` : ""}`).join(", ")} — legality depends on more than the visible state`
        : `${counterexamples} counterexamples in random walks — hypothesis incomplete`,
  };
}
