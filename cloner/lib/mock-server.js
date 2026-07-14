// MOCK/SANDBOX SERVER — wraps the enforcing `createApp` interpreter with the capability features a real
// API mock needs and echo-mocks lack: scenario overrides (force empty/notfound/error/slow per route,
// per-request), latency + error injection, a stateless sandbox mode, and a /__mock control plane.
// It never touches backend-runtime's core — it intercepts around the delegate, reusing its validation
// + shaping so a mock still ENFORCES the recovered rules and reproduces the observed response shapes.
//
//   createMockApp(db, spec, { latency, errorRate, stateless, scenarios }) → node:http handler
import { createApp, validate, buildRow, projectRow } from "./backend-runtime.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const qid = (n) => `"${String(n).replace(/"/g, '""')}"`;
function sendJson(res, code, body) {
  const payload = JSON.stringify(body);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(payload), "Cache-Control": "no-store" });
  res.end(payload);
}
function readJson(req) {
  return new Promise((resolve) => { let raw = ""; req.on("data", (c) => (raw += c)); req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); } }); req.on("error", () => resolve({})); });
}
// "products=empty,users=error:500" → { products: "empty", users: "error:500" }
function parseScenarioHeader(h) {
  const out = {}; if (!h) return out;
  for (const part of String(h).split(",")) { const i = part.indexOf("="); if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim(); }
  return out;
}

// reproduce the recovered EMPTY list envelope (mirror createApp's list response with zero rows)
function emptyList(res, resource) {
  if (!resource.listWrapper) return sendJson(res, 200, []);
  const body = { [resource.listWrapper]: [] };
  const ck = resource.countKey === undefined ? "total" : resource.countKey;
  if (ck) body[ck] = 0;
  if (resource.listMeta) for (const [k, v] of Object.entries(resource.listMeta)) body[k] = v;
  if (resource.pageLinks) for (const [k, dir] of Object.entries(resource.pageLinks)) if (dir === "prev") body[k] = null;
  return sendJson(res, 200, body);
}
const notFound = (res, resource) => sendJson(res, (resource.notFound && resource.notFound.status) || 404, resource.notFound && resource.notFound.body !== undefined ? resource.notFound.body : { error: "Not found" });

export function createMockApp(db, spec, mockConfig = {}) {
  const base = createApp(db, spec); // the real enforcing handler we delegate to
  // reference the passed object so runtime tuning (the /__mock/config control plane) mutates live config
  const config = mockConfig;
  config.latency = Number(config.latency) || 0;
  config.errorRate = Number(config.errorRate) || 0;
  config.stateless = !!config.stateless;
  const scenarios = config.scenarios = config.scenarios || {}; // sticky per-route: { resourceName: "empty"|"error:503"|"notfound"|"slow:800" }
  const resources = spec.resources || [];
  const findRes = (pathname) => resources.find((r) => pathname === r.path || pathname.startsWith(r.path + "/"));

  // apply a scenario to the matched resource; return true if it fully handled the response
  function applyScenario(res, scenario, resource, isItem, method) {
    if (scenario.startsWith("error:")) { const code = parseInt(scenario.slice(6), 10) || 500; sendJson(res, code, { error: "forced by mock scenario", scenario, mock: true }); return true; }
    if (scenario === "empty" && method === "GET" && !isItem) { emptyList(res, resource); return true; }
    if (scenario === "notfound" && method === "GET" && isItem) { notFound(res, resource); return true; }
    return false; // "slow:*" handled as latency; anything else → delegate
  }

  // STATELESS: enforce the recovered rules on a write, but synthesize the response instead of
  // persisting (reads keep serving the pristine seed). A pure frontend-dev sandbox that still 422s.
  async function statelessWrite(res, resource, req) {
    const errShape = resource.errorShape || { envelope: "errors", status: 422 };
    const input = await readJson(req);
    const idPart = "";
    if (req.method === "DELETE") return sendJson(res, 200, { deleted: true, mock: true });
    const self = null;
    const errors = validate(db, resource, input, self);
    if (Object.keys(errors).length) return sendJson(res, errShape.status || 422, { [errShape.envelope || "errors"]: errors });
    const row = buildRow(resource, input, self, new Date().toISOString());
    if (resource.primaryKey && row[resource.primaryKey] == null) { // synthesize a plausible id without inserting
      let n = 1; try { n = (db.prepare(`SELECT max(${qid(resource.primaryKey)}) AS m FROM ${qid(resource.name)}`).get().m || 0) + 1; } catch { /* seedless */ }
      row[resource.primaryKey] = n;
    }
    return sendJson(res, req.method === "PUT" ? 200 : resource.createStatus || 201, { ...projectRow(row, resource, db), mock: true });
  }

  return async function handler(req, res) {
    let url; try { url = new URL(req.url, "http://localhost"); } catch { return sendJson(res, 400, { error: "bad url" }); }
    const p = url.pathname;

    // ── /__mock control plane ──────────────────────────────────────────────────────────────────
    if (p === "/__mock" && req.method === "GET") return sendJson(res, 200, { routes: resources.map((r) => ({ name: r.name, path: r.path })), scenarios, config });
    if (p === "/__mock/spec") return sendJson(res, 200, { resources: resources.map((r) => ({ name: r.name, path: r.path, fields: r.fields })) });
    if (p === "/__mock/reset" && req.method === "POST") { if (spec.__schemaSql) db.exec(spec.__schemaSql); return sendJson(res, 200, { reset: true }); }
    if (p === "/__mock/config" && req.method === "POST") { const b = await readJson(req); if (b.latency != null) config.latency = Number(b.latency); if (b.errorRate != null) config.errorRate = Number(b.errorRate); if (b.stateless != null) config.stateless = !!b.stateless; return sendJson(res, 200, config); }
    if (p === "/__mock/scenario" && req.method === "POST") { const b = await readJson(req); if (b.route) { if (b.scenario) scenarios[b.route] = b.scenario; else delete scenarios[b.route]; } return sendJson(res, 200, scenarios); }

    const resource = findRes(p);
    const active = resource ? parseScenarioHeader(req.headers["x-mock-scenario"])[resource.name] || scenarios[resource.name] : null;

    // ── latency (global + per-request X-Mock-Latency + a `slow:<ms>` scenario) ───────────────────
    let lat = req.headers["x-mock-latency"] != null ? Number(req.headers["x-mock-latency"]) : config.latency;
    if (active && active.startsWith("slow:")) lat += parseInt(active.slice(5), 10) || 0;
    if (lat > 0) await sleep(lat);

    // ── error injection (global + per-request X-Mock-Error) ──────────────────────────────────────
    const er = req.headers["x-mock-error"] != null ? Number(req.headers["x-mock-error"]) : config.errorRate;
    if (er > 0 && Math.random() < er) return sendJson(res, 503, { error: "injected failure", mock: true });

    // ── scenario override ────────────────────────────────────────────────────────────────────────
    if (resource && active) {
      const isItem = p.slice(resource.path.length).replace(/^\//, "").length > 0;
      if (applyScenario(res, active, resource, isItem, req.method)) return;
    }

    // ── stateless writes (validate, don't persist) ───────────────────────────────────────────────
    if (config.stateless && resource && req.method !== "GET" && !p.startsWith("/__")) return statelessWrite(res, resource, req);

    return base(req, res); // delegate to the real enforcing interpreter
  };
}
