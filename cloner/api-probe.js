#!/usr/bin/env node
// Actively probe a backend's API to RECORD its observed behavior as a replayable oracle.
// Reads a recovered CloneSpec, builds the probe battery, runs it against the GOLDEN backend,
// and writes api-suite.json (request→response per step + inferred invariants) + an integrity
// manifest. This is the backend analog of the page conformance suite.
//
//   # golden = a fresh isolated instance you control (full CRUD probing is safe):
//   node cloner/api-probe.js --spec clonespec --target-cmd "node $PWD/fixture/server.js"
//   # OR a live URL (READ-ONLY unless you explicitly authorize mutations):
//   node cloner/api-probe.js --spec clonespec --base https://site --allow-mutations
//
// Safety: mutating steps are emitted ONLY with --allow-mutations, and run against a fresh
// --target-cmd instance when given. Against a bare --base live URL we stay read-only.

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import { buildApiProbePlan } from "./lib/apiprobe.js";
import { inferInvariants } from "./lib/apiconform.js";
import { analyzeProbeResults } from "./lib/apicoverage.js";
import { runApiPlan, withFreshTarget } from "./lib/apirunner.js";
import { authHeadersFromStorageState } from "./lib/authheaders.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// hosts that are explicitly safe to send writes to (designed sandboxes that don't persist).
// public API sandboxes whose PURPOSE is CRUD testing — writing to them is their intended use
// (most simulate writes without persisting; restful-api.dev / restful-booker persist but are
// explicitly public test sandboxes). Never add a real company's production host here.
const SAFE_SANDBOX = [/(^|\.)jsonplaceholder\.typicode\.com$/i, /(^|\.)reqres\.in$/i, /(^|\.)dummyjson\.com$/i, /(^|\.)fakestoreapi\.com$/i, /(^|\.)restful-api\.dev$/i, /(^|\.)restful-booker\.herokuapp\.com$/i];

function parseArgs(argv) {
  const a = { spec: path.join(__dirname, "..", "clonespec"), base: null, targetCmd: null, out: null, allowMutations: false, auth: null, authorized: false, throttle: 300, maxRequests: 500 };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--spec") a.spec = argv[++i];
    else if (k === "--base") a.base = argv[++i];
    else if (k === "--target-cmd") a.targetCmd = argv[++i];
    else if (k === "--out") a.out = argv[++i];
    else if (k === "--allow-mutations") a.allowMutations = true;
    else if (k === "--auth") a.auth = argv[++i];
    else if (k === "--authorized") a.authorized = true;
    else if (k === "--throttle") a.throttle = Number(argv[++i]);
    else if (k === "--max-requests") a.maxRequests = Number(argv[++i]);
    else if (k === "--roles") a.roles = argv[++i];
    else if (k === "--fast") a.fast = true;
  }
  if (!a.out) a.out = path.join(a.spec, "api-suite.json");
  // --target-cmd is an isolated throwaway instance → mutations are inherently safe there.
  if (a.targetCmd) a.allowMutations = true;
  return a;
}

// SAFETY: never send writes to a live third-party unless it's an isolated/sandbox/authorized
// target. Returns the effective allowMutations after enforcing the policy (and warns on downgrade).
function enforceSafety(a) {
  if (!a.allowMutations || a.targetCmd) return a.allowMutations; // isolated or already read-only
  let host = null;
  try { host = new URL(a.base).hostname; } catch {}
  const sandbox = host && SAFE_SANDBOX.some((re) => re.test(host));
  if (sandbox || a.authorized) {
    console.log(`  mutations ALLOWED against live ${host} (${sandbox ? "known safe sandbox" : "--authorized"})`);
    return true;
  }
  console.warn(`  ⚠ refusing to send writes to live ${host} without --authorized (or a safe sandbox) — DOWNGRADING to read-only.`);
  return false;
}

async function main() {
  const args = parseArgs(process.argv);
  const spec = JSON.parse(await fs.readFile(path.join(args.spec, "clonespec.json"), "utf8"));
  const allowMutations = enforceSafety(args);
  // RBAC: a --roles file maps role name → auth headers, e.g. {"admin":{"Authorization":"Bearer .."}}.
  const identities = args.roles ? JSON.parse(await fs.readFile(args.roles, "utf8")) : {};
  const roleNames = Object.keys(identities);
  let plan = buildApiProbePlan(spec, { allowMutations, roles: roleNames });
  if (plan.length > args.maxRequests) {
    console.warn(`  capping probe plan ${plan.length} → ${args.maxRequests} (--max-requests budget)`);
    plan = plan.slice(0, args.maxRequests);
  }
  const mut = plan.filter((s) => s.mutates).length;
  console.log(`API probe plan: ${plan.length} steps (${mut} mutating) | mutations ${allowMutations ? "ON" : "OFF (read-only)"}`);

  // auth: a pre-acquired session (login.js storageState) → Cookie/Bearer on every request
  let authHeaders = {};
  if (args.auth) {
    authHeaders = authHeadersFromStorageState(JSON.parse(await fs.readFile(args.auth, "utf8")), args.base || undefined);
    console.log(`  auth: ${Object.keys(authHeaders).join(", ") || "(none extracted)"} from ${args.auth}`);
  } else if (roleNames.length) {
    // RBAC: run the base CRUD/discovery lifecycle under the PRIVILEGED role (convention: first) so
    // create/update/delete succeed and the row shape + rules can be recovered; RBAC probes override
    // the identity per step to map the matrix.
    authHeaders = identities[roleNames[0]] || {};
    console.log(`  base auth = role '${roleNames[0]}' (privileged) for the lifecycle; probing roles: ${roleNames.join(", ")}`);
  }
  // --fast runs the INDEPENDENT read probes concurrently (deterministic). Gated: only drop the
  // politeness throttle on an owned/isolated/authorized target — a third party keeps its rate-limit.
  const fastOk = args.fast && (args.targetCmd || args.authorized || !args.base);
  const concurrency = fastOk ? 8 : 1;
  const throttleMs = fastOk ? 0 : (args.base && !args.targetCmd ? args.throttle : 0);
  const run = (baseURL) => runApiPlan(baseURL, plan, { throttleMs, authHeaders, identities, concurrency });
  let results;
  if (args.targetCmd) {
    console.log(`Running full plan against a fresh isolated instance: ${args.targetCmd}`);
    results = await withFreshTarget(args.targetCmd, run);
  } else if (args.base) {
    console.log(`Running against live base ${args.base}`);
    results = await run(args.base.replace(/\/$/, ""));
  } else {
    console.error("Provide --target-cmd <cmd> (isolated, recommended) or --base <url>.");
    process.exit(2);
  }

  const invariants = inferInvariants(results);
  const { discovered, coverage } = analyzeProbeResults(results);
  if (discovered.rbac) discovered.rbac.identities = identities; // token→role map for the compiler
  const suite = { spec: path.relative(path.dirname(args.out), args.spec), generatedBy: "api-probe", steps: results, invariants, discovered, coverage };
  const json = JSON.stringify(suite, null, 2);
  await fs.writeFile(args.out, json);
  await fs.writeFile(args.out.replace(/\.json$/, "-manifest.json"), JSON.stringify({ suiteHash: crypto.createHash("sha256").update(json).digest("hex"), note: "verified by api-check before grading" }, null, 2));

  const codes = {};
  for (const r of results) codes[r.response.status] = (codes[r.response.status] || 0) + 1;
  console.log(`api-suite -> ${args.out}`);
  console.log(`  steps: ${results.length} | status codes: ${Object.entries(codes).map(([c, n]) => `${c}×${n}`).join(", ")} | invariants: ${invariants.map((i) => i.kind).join(", ") || "(none)"}`);
  console.log(`  DISCOVERED — required: [${discovered.required.join(", ")}] | enums: ${JSON.stringify(discovered.enums)} | FKs: [${discovered.foreignKeys.join(", ")}] | unique: [${discovered.unique.join(", ")}]`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
