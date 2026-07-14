#!/usr/bin/env node
// DEEP MODE orchestrator — recover a site's business RULES from its CLIENT (no write access) and
// compile a deployable, rule-enforcing backend of YOUR OWN. One command, fully read-only:
//
//   node cloner/deep-crack.js --url https://app.example.com/signup [--base https://api.example.com]
//        [--auth session.json] [--graphql /graphql] [--submit-probe] --out <dir>
//
// Signals fused (see docs/scope.md): HTML form constraints, behavioral JS validation, shipped
// JS-bundle schemas, published OpenAPI/GraphQL schema, and opt-in invalid-submit→422 server rules.
// SAFETY: never submits a valid write; a SAFETY manifest records the posture + rule provenance.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { loadRobots, UA } from "./lib/robots.js";
import { MIN_THROTTLE_MS, writeSafetyManifest, isOwnedHost } from "./lib/guardrails.js";
import { recoverClientRules } from "./lib/recover-rules.js";
import { buildDeepSpec } from "./lib/deep-map.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// --token <t> → an Authorization header for fetching an auth-gated schema/introspection (Bearer unless
// the value already carries a scheme). --header "K: V" (repeatable) sets any header (e.g. X-API-Key).
export function buildAuthHeaders(a) {
  const h = { ...(a.headers || {}) };
  if (a.token) h.Authorization = /^\S+\s/.test(a.token) ? a.token : `Bearer ${a.token}`;
  return h;
}
function parseArgs(argv) {
  const a = { url: null, base: null, out: null, auth: null, graphql: "/graphql", submit: false, schemaUrl: null, maxResources: null, token: null, headers: {} };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--url") a.url = argv[++i]; else if (k === "--base") a.base = argv[++i]; else if (k === "--out") a.out = argv[++i]; else if (k === "--auth") a.auth = argv[++i]; else if (k === "--graphql") a.graphql = argv[++i]; else if (k === "--submit-probe") a.submit = true; else if (k === "--schema-url") a.schemaUrl = argv[++i]; else if (k === "--max-resources") a.maxResources = Number(argv[++i]);
    else if (k === "--token") a.token = argv[++i];
    else if (k === "--header") { const v = argv[++i]; const idx = v.indexOf(":"); if (idx > 0) a.headers[v.slice(0, idx).trim()] = v.slice(idx + 1).trim(); }
  }
  return a;
}

async function main() {
  const a = parseArgs(process.argv);
  if ((!a.url && !a.base && !a.schemaUrl) || !a.out) { console.error("usage: deep-crack.js (--url <page> | --base <api> | --schema-url <spec>) --out <dir> [--auth s.json] [--graphql /path] [--submit-probe] [--max-resources N]"); process.exit(2); }
  const base = a.base || (a.url ? new URL(a.url).origin : null) || (a.schemaUrl ? new URL(a.schemaUrl).origin : null);
  const host = new URL(base).host;
  const robots = await loadRobots(base, UA);
  const throttleMs = Math.max(MIN_THROTTLE_MS, robots.crawlDelay ? robots.crawlDelay * 1000 : 0);
  const owned = isOwnedHost(host);
  fs.mkdirSync(a.out, { recursive: true });
  console.log(`deep-crack ${host} | read-only | robots ${robots.present ? "honored" : "none"} | throttle ${throttleMs}ms`);

  const headers = buildAuthHeaders(a);
  if (Object.keys(headers).length) console.log(`  auth: sending ${Object.keys(headers).join(", ")} to the schema fetch`);
  const { sources, forms, provenance } = await recoverClientRules({ url: a.url, base, auth: a.auth, graphql: a.graphql, submit: a.submit, robots, schemaUrl: a.schemaUrl, maxResources: a.maxResources, headers }, console.log);
  if (!sources.length) { console.error("no rules recovered (no schema, no forms, no JS schemas)"); process.exit(1); }

  const { clonespec, suite } = buildDeepSpec(forms, { target: base, ruleSources: sources.map((s) => s.name) });
  fs.writeFileSync(path.join(a.out, "clonespec.json"), JSON.stringify(clonespec, null, 2));
  fs.writeFileSync(path.join(a.out, "api-suite.json"), JSON.stringify(suite, null, 2));
  execFileSync("node", [path.join(__dirname, "compile-backend.js"), "--spec", a.out, "--out", path.join(a.out, "clone-api")], { stdio: "inherit" });

  writeSafetyManifest(a.out, { base, host, mode: owned ? "owned-deep" : "read-only-observation", robots, throttleMs, owned });
  fs.appendFileSync(path.join(a.out, "SAFETY.md"), `\n## Deep-mode rule recovery\n- Sources: ${sources.map((s) => s.name).join(", ")}\n- NO form was submitted with valid data; NO valid write was ever sent (GraphQL introspection is a read query).\n- Rules recovered, not code (IP-clean).\n\n### Rule provenance\n${Object.entries(provenance).map(([p, fields]) => `- ${p}: ${Object.entries(fields).map(([f, srcs]) => `${f}(${srcs.join("+")})`).join(", ")}`).join("\n")}\n`);

  const total = forms.reduce((n, f) => n + f.fields.length, 0);
  console.log(`\ndeep-crack → ${a.out} | ${forms.length} resource(s), ${total} fields with recovered rules | sources: ${sources.map((s) => s.name).join(", ")}`);
  console.log(`enforcing backend: node ${path.join(a.out, "clone-api", "server.js")}`);
}

// run main only when invoked directly (not when imported for buildAuthHeaders/etc.) — robust to
// relative argv paths and symlinked dirs.
const isMain = process.argv[1] && (() => { try { return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]); } catch { return false; } })();
if (isMain) main().catch((e) => { console.error(e); process.exit(1); });
