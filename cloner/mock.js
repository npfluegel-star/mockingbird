#!/usr/bin/env node
// mockingbird MOCK — stand up an instant, rule-ENFORCING mock/sandbox backend from any target (a
// published schema, a live API, a site, or a prebuilt --spec). Same recovery+compile engine as the
// clone, served through the mock middleware (scenario overrides, latency/error injection, stateless
// sandbox, /__mock control plane). One command, realistic data, real validation — not an echo mock.
//
//   node cloner/mock.js --schema-url <openapi>            [--port 4000]
//   node cloner/mock.js --base <api> --paths /a,/b [--api-submit]
//   node cloner/mock.js --spec <clone-api-dir>            # skip recovery, serve a prebuilt spec
//   flags: --latency <ms> --error-rate <0..1> --stateless --scenarios <file.json> --max-resources <n> --db <file> --emit <dir>

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { createMockApp } from "./lib/mock-server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const a = { spec: null, port: 4000, latency: 0, errorRate: 0, stateless: false, scenarios: {}, db: ":memory:", emit: null, passthrough: [] };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--spec") a.spec = argv[++i];
    else if (k === "--port") a.port = Number(argv[++i]);
    else if (k === "--latency") a.latency = Number(argv[++i]);
    else if (k === "--error-rate") a.errorRate = Number(argv[++i]);
    else if (k === "--stateless") a.stateless = true;
    else if (k === "--scenarios") { try { a.scenarios = JSON.parse(fs.readFileSync(argv[++i], "utf8")); } catch { a.scenarios = {}; } }
    else if (k === "--db") a.db = argv[++i];
    else if (k === "--emit") a.emit = argv[++i];
    else a.passthrough.push(k, ...(k.startsWith("--") && argv[i + 1] && !argv[i + 1].startsWith("--") ? [argv[++i]] : []));
  }
  return a;
}

// produce a clone-api dir: either the prebuilt --spec, or recover into a temp dir via the same engine
// full-clone uses (fuse-clone for --paths, deep-crack for a pure schema target).
function resolveCloneApi(a) {
  if (a.spec) { const d = fs.existsSync(path.join(a.spec, "rules.json")) ? a.spec : path.join(a.spec, "clone-api"); return d; }
  const engine = a.passthrough.includes("--paths") ? "fuse-clone.js" : "deep-crack.js";
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "mb-mock-"));
  console.log(`[recover] ${engine} → ${out}`);
  execFileSync("node", [path.join(__dirname, engine), ...a.passthrough, "--out", out], { stdio: "inherit" });
  return path.join(out, "clone-api");
}

const EMIT_SERVER = `import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createMockApp } from "./mock-server.js";
const dir = path.dirname(fileURLToPath(import.meta.url));
const rules = JSON.parse(fs.readFileSync(path.join(dir, "rules.json"), "utf8"));
rules.__schemaSql = fs.readFileSync(path.join(dir, "schema.sql"), "utf8");
const db = new DatabaseSync(process.env.MOCK_DB || ":memory:");
db.exec(rules.__schemaSql);
const cfg = { latency: +(process.env.MOCK_LATENCY || 0), errorRate: +(process.env.MOCK_ERROR_RATE || 0), stateless: process.env.MOCK_STATELESS === "1", scenarios: {} };
http.createServer(createMockApp(db, rules, cfg)).listen(process.env.PORT || 4000, () => console.log("mock on http://localhost:" + (process.env.PORT || 4000) + "  (control: /__mock)"));
`;

async function main() {
  const a = parseArgs(process.argv);
  if (!a.spec && !a.passthrough.length) { console.error("usage: mock.js (--schema-url <spec> | --base <api> --paths /a,/b | --spec <dir>) [--port 4000] [--latency ms] [--error-rate r] [--stateless] [--scenarios f]"); process.exit(2); }

  const cloneApi = resolveCloneApi(a);
  const rules = JSON.parse(fs.readFileSync(path.join(cloneApi, "rules.json"), "utf8"));
  rules.__schemaSql = fs.readFileSync(path.join(cloneApi, "schema.sql"), "utf8");

  if (a.emit) { // write a standalone mock server the user can run themselves
    fs.mkdirSync(a.emit, { recursive: true });
    for (const f of ["rules.json", "schema.sql"]) fs.copyFileSync(path.join(cloneApi, f), path.join(a.emit, f));
    fs.copyFileSync(path.join(__dirname, "lib", "mock-server.js"), path.join(a.emit, "mock-server.js"));
    fs.copyFileSync(path.join(__dirname, "lib", "backend-runtime.js"), path.join(a.emit, "backend-runtime.js"));
    fs.copyFileSync(path.join(__dirname, "lib", "transforms.js"), path.join(a.emit, "transforms.js"));
    fs.writeFileSync(path.join(a.emit, "server.js"), EMIT_SERVER);
    fs.writeFileSync(path.join(a.emit, "package.json"), '{"type":"module","private":true}\n');
    console.log(`emitted standalone mock → ${a.emit} (node ${path.join(a.emit, "server.js")})`);
  }

  const db = new DatabaseSync(a.db);
  const initialised = a.db !== ":memory:" && db.prepare("SELECT name FROM sqlite_master WHERE type='table' LIMIT 1").get();
  if (!initialised) db.exec(rules.__schemaSql);

  const handler = createMockApp(db, rules, { latency: a.latency, errorRate: a.errorRate, stateless: a.stateless, scenarios: a.scenarios });
  http.createServer(handler).listen(a.port, () => {
    console.log(`\nmock backend on http://localhost:${a.port}  (${(rules.resources || []).length} resources${a.stateless ? ", stateless" : ""}${a.latency ? `, +${a.latency}ms` : ""}${a.errorRate ? `, ${a.errorRate * 100}% errors` : ""})`);
    console.log(`  routes:   ${(rules.resources || []).slice(0, 8).map((r) => r.path).join("  ")}${(rules.resources || []).length > 8 ? " …" : ""}`);
    console.log(`  control:  GET /__mock · GET /__mock/spec · POST /__mock/{scenario,config,reset}`);
    console.log(`  scenarios: header  X-Mock-Scenario: <route>=empty|notfound|error:500|slow:800   (per request)`);
  });
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
