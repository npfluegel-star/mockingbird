#!/usr/bin/env node
// Bootstrap a minimal clonespec for a pure-API target (no UI to crawl): GET each named collection
// (list + one item), infer the apiContract + dataModel + seedState from the responses, and assume
// standard REST verbs (POST/PUT/DELETE) per collection so the active probe battery has something to
// drive. Read-only — issues only GETs. Output feeds api-probe / backend-crack.
//
//   node cloner/api-observe.js --base https://jsonplaceholder.typicode.com --paths /posts,/users --out <specdir>

import fs from "node:fs";
import path from "node:path";
import { request } from "./lib/httpclient.js";
import { buildApiContract, buildDataModel, inferType } from "./lib/infer.js";
import { loadRobots, UA } from "./lib/robots.js";
import { MIN_THROTTLE_MS, writeSafetyManifest, isOwnedHost } from "./lib/guardrails.js";
import { mapLimit } from "./lib/pool.js";

function parseArgs(argv) {
  const a = { base: null, paths: [], out: null, throttle: 200, auth: null, concurrency: 1, fast: false };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--base") a.base = argv[++i];
    else if (k === "--paths") a.paths = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (k === "--out") a.out = argv[++i];
    else if (k === "--throttle") a.throttle = Number(argv[++i]);
    else if (k === "--auth") a.auth = argv[++i];
    else if (k === "--concurrency") a.concurrency = Number(argv[++i]);
    else if (k === "--fast") a.fast = true;
    else if (k === "--authorized") a.authorized = true;
  }
  return a;
}

const arrOf = (b) => (Array.isArray(b) ? b : b && typeof b === "object" ? Object.values(b).find(Array.isArray) || [] : []);
const OUTPUT = /^(id|.*_?id|created_?at|updated_?at|.*At)$/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const a = parseArgs(process.argv);
  if (!a.base || !a.paths.length || !a.out) { console.error("usage: api-observe.js --base <url> --paths /a,/b --out <specDir>"); process.exit(2); }
  const headers = a.auth ? { Authorization: a.auth, "User-Agent": UA } : { "User-Agent": UA };
  const entries = [];
  const seedCollections = [];

  // GUARDRAILS: honor robots.txt + a Crawl-delay-aware politeness rate-limit. Read-only (GETs only).
  let host = null; try { host = new URL(a.base).host; } catch {}
  const robots = await loadRobots(a.base, UA);
  // --fast (raise concurrency + drop throttle) is GATED to owned/--authorized targets; a third party
  // keeps robots + the politeness floor even with --fast (safety unchanged).
  const fastOk = a.fast && (isOwnedHost(host) || a.authorized);
  if (a.fast && !fastOk) console.warn("  ⚠ --fast ignored on a non-owned/non-authorized host — keeping rate-limit");
  if (fastOk) a.concurrency = Math.max(a.concurrency, 8);
  const throttle = fastOk ? 0 : Math.max(a.throttle, MIN_THROTTLE_MS, robots.crawlDelay ? robots.crawlDelay * 1000 : 0);
  console.log(`  guardrails: read-only observation of ${host} | robots ${robots.present ? "honored" : "none"}${robots.crawlDelay ? ` (crawl-delay ${robots.crawlDelay}s)` : ""} | throttle ${throttle}ms | concurrency ${a.concurrency}`);
  writeSafetyManifest(a.out, { base: a.base, host, mode: "read-only-observation", robots, throttleMs: throttle, owned: false });

  // observe each collection (list + one item, read-only). Collections are INDEPENDENT → fetch them
  // with bounded concurrency (results collected per-path, then flattened in path order for
  // deterministic output). Each worker still throttles between its own requests (politeness).
  const perPath = async (p) => {
    const probePath = (() => { try { return new URL(a.base.replace(/\/+$/, "") + "/" + p.replace(/^\/+/, "")).pathname; } catch { return p; } })();
    if (!robots.allow(probePath)) { console.warn(`  ${p}: DISALLOWED by robots.txt — skipping`); return null; }
    const list = await request(a.base, { method: "GET", path: p, headers });
    await sleep(throttle);
    if (list.status >= 400) { console.warn(`  ${p}: list ${list.status} — skipping`); return null; }
    const arr = arrOf(list.body);
    const ent = [{ method: "GET", url: p, status: list.status, contentType: "application/json", responseBody: list.body }];

    const first = arr[0] || {};
    const id = first && (first.id ?? first._id ?? first.bookingid) != null ? (first.id ?? first._id ?? first.bookingid) : 1;
    const item = await request(a.base, { method: "GET", path: `${p}/${id}`, headers });
    await sleep(throttle);
    const itemBody = item.status < 400 && item.body && typeof item.body === "object" && !Array.isArray(item.body) ? item.body : first;
    const itemPath = `${p}/:id`; // we KNOW this segment is the id — sidesteps normalizePath for slug ids
    ent.push({ method: "GET", url: itemPath, status: item.status < 400 ? item.status : 200, contentType: "application/json", responseBody: itemBody });

    const writeShape = {};
    for (const [k, v] of Object.entries(itemBody || {})) if (!OUTPUT.test(k)) writeShape[k] = v;
    ent.push({ method: "POST", url: p, status: 201, contentType: "application/json", requestBody: writeShape, responseBody: itemBody });
    ent.push({ method: "PUT", url: itemPath, status: 200, contentType: "application/json", requestBody: writeShape, responseBody: itemBody });
    ent.push({ method: "DELETE", url: itemPath, status: 200, contentType: "application/json", responseBody: { deleted: true } });

    const ids = arr.map((x) => x && (x.id ?? x._id ?? x.bookingid)).filter((v) => typeof v === "number");
    const dist = {};
    if (arr.length) for (const key of Object.keys(arr[0] || {})) {
      const vals = arr.map((x) => x && x[key]).filter((v) => v !== undefined && (typeof v === "string" || typeof v === "number" || typeof v === "boolean"));
      const uniq = [...new Set(vals)];
      if (vals.length && uniq.length > 0 && uniq.length <= 6 && !OUTPUT.test(key)) { dist[key] = {}; for (const v of vals) dist[key][v] = (dist[key][v] || 0) + 1; }
    }
    console.log(`  ${p}: ${arr.length} items | fields: ${Object.keys(itemBody || {}).join(",") || "(none)"}`);
    return { entries: ent, seedCol: { path: p, total: arr.length, nextId: (ids.length ? Math.max(...ids) : arr.length) + 1, idsObserved: ids.slice(0, 50), fieldDistributions: dist, filteredObservations: [] } };
  };
  for (const r of await mapLimit(a.paths, a.concurrency, perPath)) if (r) { entries.push(...r.entries); seedCollections.push(r.seedCol); }

  const apiContract = buildApiContract(entries);
  const dataModel = buildDataModel(apiContract);
  const spec = {
    version: "observed", target: a.base, generatedFrom: "api-observe",
    dataModel: dataModel.length ? dataModel : [{ name: "Item", sources: ["api"], fields: [] }],
    apiContract: apiContract.map((ep) => ({ method: ep.method, path: ep.path, query: ep.query, request: ep.requestShape !== undefined ? renderShape(ep.requestShape) : undefined, responses: ep.responses })),
    seedState: { collections: seedCollections },
    validation: { endpoints: [] },
  };
  fs.mkdirSync(a.out, { recursive: true });
  fs.writeFileSync(path.join(a.out, "clonespec.json"), JSON.stringify(spec, null, 2));
  console.log(`clonespec → ${path.join(a.out, "clonespec.json")} | ${dataModel.length} entities, ${apiContract.length} endpoints`);
}

// render an inferred requestShape object → the "{ a: T, b: T }" string inputFieldNames parses
import { renderType } from "./lib/infer.js";
const renderShape = (shape) => (shape && shape.kind === "object" ? renderType(shape) : typeof shape === "string" ? shape : undefined);

main().catch((e) => { console.error(e); process.exit(1); });
