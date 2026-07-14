// Pre-warm capture cache — the "instant demo" path. A capture is expensive (fetch huge spec, compile
// hundreds of tables); caching the produced artifact by target lets a live run SKIP recovery and just
// boot. Keyed by a stable hash of the capture args (schema-url / base+paths+graphql).
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

export const CACHE_ROOT = path.join(os.homedir(), "mb-scratch", "cache");

// a stable slug for a target's capture args (host + a short hash of the full arg string)
export function cacheKey(args) {
  const s = JSON.stringify(args);
  let host = "target";
  try { host = new URL(args.schemaUrl || args.url || args.base).host.replace(/[^a-z0-9.]/gi, "-"); } catch { /* keep */ }
  return `${host}-${crypto.createHash("sha1").update(s).digest("hex").slice(0, 10)}`;
}

export const cacheDirFor = (key) => path.join(CACHE_ROOT, key);

// fresh iff the cached deployable exists and is younger than maxAgeMs (default 24h)
export function isFresh(dir, maxAgeMs = 24 * 3600 * 1000) {
  const server = path.join(dir, "server.js");
  if (!fs.existsSync(server)) return false;
  try { return Date.now() - fs.statSync(server).mtimeMs < maxAgeMs; } catch { return false; }
}

export function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src)) { const s = path.join(src, e); const d = path.join(dst, e); fs.statSync(s).isDirectory() ? copyDir(s, d) : fs.copyFileSync(s, d); }
}

// save a freshly-built clone dir into the cache (drops the runtime data.db so the cache reseeds clean)
export function saveToCache(outDir, key) {
  const dir = cacheDirFor(key);
  fs.rmSync(dir, { recursive: true, force: true });
  copyDir(outDir, dir);
  fs.rmSync(path.join(dir, "data.db"), { force: true });
  return dir;
}
