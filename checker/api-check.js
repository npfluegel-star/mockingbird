#!/usr/bin/env node
// Replay the API probe plan against a CANDIDATE backend and grade how much of the golden's
// observed behavior it reproduces (status + response shape per step, plus cross-step
// invariants). The backend analog of checker/check.js.
//
//   node checker/api-check.js --spec clonespec --target-cmd "node $PWD/clone-api/server.js"
//   node checker/api-check.js --spec clonespec --base http://localhost:5300
//
// Verifies the api-suite integrity hash before grading (an oracle a candidate can't edit).

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import { buildApiProbePlan } from "../cloner/lib/apiprobe.js";
import { gradeApiResponses } from "../cloner/lib/apiconform.js";
import { runApiPlan, withFreshTarget } from "../cloner/lib/apirunner.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const a = { spec: path.join(__dirname, "..", "clonespec"), base: null, targetCmd: null, report: null };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--spec") a.spec = argv[++i];
    else if (k === "--base") a.base = argv[++i];
    else if (k === "--target-cmd") a.targetCmd = argv[++i];
    else if (k === "--report") a.report = argv[++i];
  }
  if (!a.report) a.report = path.join(a.spec, "api-conformance-report.json");
  return a;
}

async function main() {
  const args = parseArgs(process.argv);
  const spec = JSON.parse(await fs.readFile(path.join(args.spec, "clonespec.json"), "utf8"));
  const suitePath = path.join(args.spec, "api-suite.json");
  const suiteJson = await fs.readFile(suitePath, "utf8");
  const suite = JSON.parse(suiteJson);

  // oracle integrity: refuse to grade against a tampered suite
  try {
    const manifest = JSON.parse(await fs.readFile(suitePath.replace(/\.json$/, "-manifest.json"), "utf8"));
    const actual = crypto.createHash("sha256").update(suiteJson).digest("hex");
    if (manifest.suiteHash !== actual) {
      console.error("✗ api-suite TAMPERED — hash mismatch; refusing to grade.");
      process.exit(3);
    }
    console.log("oracle intact ✓");
  } catch {
    console.log("(no api-suite manifest — grading without integrity check)");
  }

  const plan = buildApiProbePlan(spec, { allowMutations: true });
  const run = (baseURL) => runApiPlan(baseURL, plan);
  let candidate;
  if (args.targetCmd) {
    console.log(`Grading candidate (fresh isolated instance): ${args.targetCmd}`);
    candidate = await withFreshTarget(args.targetCmd, run);
  } else if (args.base) {
    console.log(`Grading candidate at ${args.base}`);
    candidate = await run(args.base.replace(/\/$/, ""));
  } else {
    console.error("Provide --target-cmd <cmd> or --base <url> for the candidate backend.");
    process.exit(2);
  }

  const result = gradeApiResponses(suite.steps, candidate);
  const report = { checkedAt: new Date().toISOString(), score: result.score, passed: result.passed, total: result.total, divergences: result.divergences, candidate };
  await fs.mkdir(path.dirname(args.report), { recursive: true });
  await fs.writeFile(args.report, JSON.stringify(report, null, 2));

  console.log(`\nAPI conformance: ${result.passed}/${result.total} checks  →  score ${result.score}`);
  if (result.divergences.length) {
    console.log("Divergences:");
    for (const d of result.divergences.slice(0, 20)) console.log(`  • [${d.step}] ${d.kind}: ${JSON.stringify({ golden: d.golden, candidate: d.candidate, detail: d.detail })}`);
    process.exitCode = 1;
  } else {
    console.log("✅ Candidate reproduces all observed backend behavior.");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
