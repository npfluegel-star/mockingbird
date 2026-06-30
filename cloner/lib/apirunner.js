// Execute an API probe plan against a backend, sequentially, threading captured variables
// between steps (the CRUD lifecycle reads/updates/deletes the id returned by create). Also
// provides fresh-instance isolation: spin up a throwaway target (resets on start), run the
// whole plan against it, tear it down — so mutating probes never touch shared/live state.

import { spawn } from "node:child_process";
import http from "node:http";
import { request } from "./httpclient.js";
import { getFreePort } from "./target.js";

// {var} placeholders are filled from previously-captured values (path-encoded).
const resolvePath = (path, captured) => path.replace(/\{(\w+)\}/g, (m, v) => (captured[v] !== undefined ? encodeURIComponent(captured[v]) : m));
// header values template {var} too (raw, not URL-encoded) — e.g. `Authorization: Bearer {token}`.
const resolveStr = (s, captured) => String(s).replace(/\{(\w+)\}/g, (m, v) => (captured[v] !== undefined ? captured[v] : m));

// Run the plan in order against baseURL; return one result per step. `authHeaders` (a static
// session — Cookie/Bearer) is sent on every request; per-step `headers` (with {var} templating)
// layer on top, so an authed flow can capture a login token and reuse it downstream.
export async function runApiPlan(baseURL, plan, { throttleMs = 0, authHeaders = {} } = {}) {
  const captured = {};
  const results = [];
  for (const step of plan) {
    const path = resolvePath(step.path, captured);
    const headers = { ...authHeaders };
    if (step.headers) for (const [k, v] of Object.entries(step.headers)) headers[k] = resolveStr(v, captured);
    let res;
    try {
      res = await request(baseURL, { method: step.method, path, body: step.body, headers });
    } catch (e) {
      res = { status: 0, contentType: "", body: { error: String(e.message || e) } };
    }
    if (step.capture && res.body && typeof res.body === "object") {
      for (const [v, field] of Object.entries(step.capture)) captured[v] = res.body[field];
    }
    results.push({
      name: step.name,
      method: step.method,
      path,
      mutates: !!step.mutates,
      request: step.body !== undefined ? { body: step.body } : {},
      response: { status: res.status, contentType: res.contentType, body: res.body },
      ...(step.capture ? { captured: { ...captured } } : {}),
      ...(step.discover ? { discover: step.discover } : {}),
    });
    if (throttleMs) await new Promise((r) => setTimeout(r, throttleMs));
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
