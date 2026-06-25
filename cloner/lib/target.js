// State isolation for mutation probes. A probe that creates/updates/deletes must not
// leak state into other probes, so each `mutates:true` probe runs against a FRESH
// target instance on its own port, which is torn down afterward. Read-only probes keep
// the fast shared-server path.
//
// The target command is a plain argv (no shell); PORT is injected via env. Both the
// fixture and the clone honor `PORT` and reset their in-memory store on each start, so
// a fresh process == a clean slate.

import net from "node:net";
import http from "node:http";
import { spawn } from "node:child_process";
import { runProbe } from "./recorder.js";

export function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function spawnTarget(cmd, port) {
  const parts = cmd.trim().split(/\s+/); // paths with spaces unsupported (v1)
  return spawn(parts[0], parts.slice(1), { env: { ...process.env, PORT: String(port) }, stdio: "ignore" });
}

function waitForListen(baseURL, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get(baseURL, (res) => {
        res.destroy();
        resolve(true);
      });
      req.on("error", () => {
        if (Date.now() > deadline) reject(new Error(`target did not start listening: ${baseURL}`));
        else setTimeout(tick, 150);
      });
    };
    tick();
  });
}

// Spawn a fresh target, run ONE probe against it, tear it down. Returns runProbe's result.
export async function runProbeIsolated(context, targetCmd, probe, outDir, opts = {}) {
  const port = await getFreePort();
  const child = spawnTarget(targetCmd, port);
  try {
    await waitForListen(`http://localhost:${port}`);
    return await runProbe(context, `http://localhost:${port}`, probe, outDir, opts);
  } catch (e) {
    return { id: probe.id, ok: false, error: `isolation: ${e.message}` };
  } finally {
    try {
      child.kill("SIGKILL");
    } catch {
      /* already gone */
    }
  }
}

// Order probes so all read-only ones run first (shared server), then mutating ones.
export function orderProbes(probes) {
  return [...probes].sort((a, b) => (a.mutates ? 1 : 0) - (b.mutates ? 1 : 0));
}
