// Shared HTTP helpers for the synthetic-case oracles. Each case is a REAL http server the unmodified
// prober (cloner/lib/prober.js) hits over the wire. The helpers here are deliberately tiny so each
// case file reads as a standalone server with its own hidden business logic.
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

export const norm = (s) => String(s).trim().toLowerCase();
export const isEmail = (s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(s));
export const sha = (s) => "sha256:" + crypto.createHash("sha256").update(String(s)).digest("hex").slice(0, 16);
export const rand = () => crypto.randomBytes(6).toString("hex");

export function json(res, code, body) {
  const p = JSON.stringify(body);
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(p);
}
export function readBody(req) {
  return new Promise((r) => {
    let s = "";
    req.on("data", (c) => (s += c));
    req.on("end", () => { try { r(s ? JSON.parse(s) : {}); } catch { r({}); } });
  });
}

// Build a single-resource CRUD server from a handler(req,res,id,body,ctx). Parses /<path> and /<path>/<id>.
export function crudServer(path, handle) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname !== path && !url.pathname.startsWith(path + "/")) return json(res, 404, { error: "not found" });
    const rest = url.pathname.slice(path.length).replace(/^\//, "");
    const id = rest ? Number(rest) : null;
    const body = req.method === "POST" || req.method === "PUT" ? await readBody(req) : null;
    try { await handle(req, res, id, body, { url }); }
    catch (e) { json(res, 500, { error: String(e && e.message || e) }); }
  });
}

// Boot helper for `node <case>.js` — listens on an ephemeral port and prints where.
export function bootIfMain(meta, importMetaUrl) {
  const path = fileURLToPath(importMetaUrl);
  let isMain = false;
  try { isMain = !!process.argv[1] && fs.realpathSync(path) === fs.realpathSync(process.argv[1]); } catch { isMain = false; }
  if (!isMain) return;
  const server = meta.createServer();
  server.listen(0, () => {
    const port = server.address().port;
    console.log(`[${meta.name}] listening on http://localhost:${port}${meta.path}`);
    console.log(`  probeable behaviors:    ${meta.hidden.filter((h) => h.probeClass === "probeable").length}`);
    console.log(`  un-probeable behaviors: ${meta.hidden.filter((h) => h.probeClass === "un-probeable").length}`);
  });
}
