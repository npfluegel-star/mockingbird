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
import { runApiPlan, withFreshTarget } from "./lib/apirunner.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const a = { spec: path.join(__dirname, "..", "clonespec"), base: null, targetCmd: null, out: null, allowMutations: false };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--spec") a.spec = argv[++i];
    else if (k === "--base") a.base = argv[++i];
    else if (k === "--target-cmd") a.targetCmd = argv[++i];
    else if (k === "--out") a.out = argv[++i];
    else if (k === "--allow-mutations") a.allowMutations = true;
  }
  if (!a.out) a.out = path.join(a.spec, "api-suite.json");
  // --target-cmd is an isolated throwaway instance → mutations are inherently safe there
  if (a.targetCmd) a.allowMutations = true;
  return a;
}

async function main() {
  const args = parseArgs(process.argv);
  const spec = JSON.parse(await fs.readFile(path.join(args.spec, "clonespec.json"), "utf8"));
  const plan = buildApiProbePlan(spec, { allowMutations: args.allowMutations });
  const mut = plan.filter((s) => s.mutates).length;
  console.log(`API probe plan: ${plan.length} steps (${mut} mutating) | mutations ${args.allowMutations ? "ON" : "OFF (read-only)"}`);

  const run = (baseURL) => runApiPlan(baseURL, plan, { throttleMs: args.base && !args.targetCmd ? 200 : 0 });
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
  const suite = { spec: path.relative(path.dirname(args.out), args.spec), generatedBy: "api-probe", steps: results, invariants };
  const json = JSON.stringify(suite, null, 2);
  await fs.writeFile(args.out, json);
  await fs.writeFile(args.out.replace(/\.json$/, "-manifest.json"), JSON.stringify({ suiteHash: crypto.createHash("sha256").update(json).digest("hex"), note: "verified by api-check before grading" }, null, 2));

  const codes = {};
  for (const r of results) codes[r.response.status] = (codes[r.response.status] || 0) + 1;
  console.log(`api-suite -> ${args.out}`);
  console.log(`  steps: ${results.length} | status codes: ${Object.entries(codes).map(([c, n]) => `${c}×${n}`).join(", ")} | invariants: ${invariants.map((i) => i.kind).join(", ") || "(none)"}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
