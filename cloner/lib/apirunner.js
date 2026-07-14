// Execute an API probe plan against a backend, sequentially, threading captured variables
// between steps (the CRUD lifecycle reads/updates/deletes the id returned by create). Also
// provides fresh-instance isolation: spin up a throwaway target (resets on start), run the
// whole plan against it, tear it down — so mutating probes never touch shared/live state.

import { spawn } from "node:child_process";
import http from "node:http";
import { request } from "./httpclient.js";
import { getFreePort } from "./target.js";
import { mapLimit } from "./pool.js";

// {var} placeholders are filled from previously-captured values (path-encoded).
const resolvePath = (path, captured) => path.replace(/\{(\w+)\}/g, (m, v) => (captured[v] !== undefined ? encodeURIComponent(captured[v]) : m));
// header values template {var} too (raw, not URL-encoded) — e.g. `Authorization: Bearer {token}`.
const resolveStr = (s, captured) => String(s).replace(/\{(\w+)\}/g, (m, v) => (captured[v] !== undefined ? captured[v] : m));
// body values template {var} too, so a cross-resource probe can reference a captured parent id
// (e.g. a child create with `{ contactId: "{se_pid}" }`). A whole-value `"{var}"` keeps the
// captured value's NATIVE type (a numeric id stays a number); embedded {var}s do string interp.
function resolveBody(body, captured) {
  if (typeof body === "string") {
    const m = /^\{(\w+)\}$/.exec(body);
    if (m && captured[m[1]] !== undefined) return captured[m[1]];
    return resolveStr(body, captured);
  }
  if (Array.isArray(body)) return body.map((v) => resolveBody(v, captured));
  if (body && typeof body === "object") { const o = {}; for (const [k, v] of Object.entries(body)) o[k] = resolveBody(v, captured); return o; }
  return body;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A step is INDEPENDENT (safely parallelizable) iff it neither mutates, captures, runs under a role
// identity, nor references a captured {var} — i.e. it can't affect or depend on any other step. The
// dependent lifecycle/side-effect/aggregate/RBAC chains stay strictly ordered.
const hasTemplate = (s) => /\{/.test(s.path) || (s.headers && /\{/.test(JSON.stringify(s.headers))) || (s.body !== undefined && /\{/.test(JSON.stringify(s.body)));
const independent = (s) => !s.mutates && !s.capture && s.identity === undefined && !hasTemplate(s);

async function execStep(baseURL, step, captured, authHeaders, identities) {
  const path = resolvePath(step.path, captured);
  // a step's `identity` (a named role session) REPLACES the base auth — this is how RBAC probes
  // replay the SAME operation under admin / viewer / anon. Replace (not merge) so an `anon`
  // identity with empty headers is truly unauthenticated, not the base auth leaking through.
  const headers = step.identity !== undefined ? { ...(identities[step.identity] || {}) } : { ...authHeaders };
  if (step.headers) for (const [k, v] of Object.entries(step.headers)) headers[k] = resolveStr(v, captured);
  const body = step.body !== undefined ? resolveBody(step.body, captured) : undefined;
  let res;
  try { res = await request(baseURL, { method: step.method, path, body, headers }); }
  catch (e) { res = { status: 0, contentType: "", body: { error: String(e.message || e) } }; }
  if (step.capture && res.body && typeof res.body === "object") for (const [v, field] of Object.entries(step.capture)) captured[v] = res.body[field];
  return {
    name: step.name, method: step.method, path, mutates: !!step.mutates,
    request: step.body !== undefined ? { body: step.body } : {},
    response: { status: res.status, contentType: res.contentType, body: res.body },
    ...(step.capture ? { captured: { ...captured } } : {}),
    ...(step.discover ? { discover: step.discover } : {}),
    ...(step.identity ? { identity: step.identity } : {}),
  };
}

// Run the plan against baseURL; return one result per step IN PLAN ORDER (so downstream analysis is
// deterministic). `concurrency>1` runs the INDEPENDENT read probes in parallel (the whole read-only
// battery is independent) while the dependent chains run sequentially, threading captured vars.
export async function runApiPlan(baseURL, plan, { throttleMs = 0, authHeaders = {}, identities = {}, concurrency = 1 } = {}) {
  const results = new Array(plan.length);
  const captured = {};
  const indep = [];
  for (let i = 0; i < plan.length; i++) {
    if (independent(plan[i])) { indep.push(i); continue; }
    results[i] = await execStep(baseURL, plan[i], captured, authHeaders, identities); // dependent: ordered, threaded
    if (throttleMs) await sleep(throttleMs);
  }
  if (concurrency > 1) {
    await mapLimit(indep, concurrency, async (i) => { results[i] = await execStep(baseURL, plan[i], {}, authHeaders, identities); });
  } else {
    for (const i of indep) { results[i] = await execStep(baseURL, plan[i], {}, authHeaders, identities); if (throttleMs) await sleep(throttleMs); }
  }
  return results;
}

function waitUp(baseURL, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get(baseURL, (res) => {
        res.resume();
        resolve();
      });
      req.on("error", () => (Date.now() < deadline ? setTimeout(tick, 150) : reject(new Error("target did not start: " + baseURL))));
    };
    tick();
  });
}

// Spawn a fresh target (PORT injected, no shell), run fn(baseURL), always tear down.
export async function withFreshTarget(targetCmd, fn) {
  const port = await getFreePort();
  const parts = targetCmd.trim().split(/\s+/);
  const child = spawn(parts[0], parts.slice(1), { env: { ...process.env, PORT: String(port) }, stdio: "ignore" });
  const baseURL = `http://localhost:${port}`;
  try {
    await waitUp(baseURL);
    return await fn(baseURL);
  } finally {
    child.kill("SIGKILL");
  }
}
