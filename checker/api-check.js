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
import { summarizeRun } from "../cloner/lib/apicoverage.js";
import { runApiPlan, withFreshTarget } from "../cloner/lib/apirunner.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Turn graded divergences into natural-language repair instructions for a rebuild iteration —
// the backend analog of checker/check.js fixTaskFor. Each names exactly what the real backend
// did so the next reconstruction can match it.
function backendFixTasks(divergences, suite) {
  const rule = (s) => (suite.steps.find((x) => x.name === s) || {});
  return divergences.map((d) => {
    if (d.kind === "status") return `[${d.step}] returns ${d.candidate} but the real backend returns ${d.golden}. ${d.step.includes("discover-fk") ? "Reject an unknown foreign-key reference (422)." : d.step.includes("discover-required") ? "This field is REQUIRED (422 when omitted)." : d.step.includes("discover-enum") ? "This field is enum-constrained (422 on an out-of-domain value)." : d.step.includes("discover-unique") ? "This field must be UNIQUE (422 on a duplicate)." : "Match the status code."}`;
    if (d.kind === "shape") return `[${d.step}] response shape ${d.candidate} ≠ ${d.golden}. Match the keys (a list is { items, total }-style; create returns the full entity).`;
    if (d.kind === "missing") return `[${d.step}] the candidate never handled this call — implement the endpoint.`;
    if (d.kind === "computed-field") return `Computed field broken: ${d.detail}. Derive it server-side.`;
    if (d.step === "<invariant>") return `Invariant ${d.kind} broken: ${d.detail}.`;
    return JSON.stringify(d);
  });
}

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

  // rebuild the SAME plan the golden used — including RBAC role probes — reading the role→auth map
  // the probe stored in the suite, so the replay steps align 1:1 for grading.
  const identities = (suite.discovered && suite.discovered.rbac && suite.discovered.rbac.identities) || {};
  const roleNames = Object.keys(identities);
  const plan = buildApiProbePlan(spec, { allowMutations: true, roles: roleNames });
  // base auth = the privileged (first) role, matching how the golden suite was probed, so the base
  // CRUD lifecycle replays identically; RBAC steps carry their own identity.
  const authHeaders = roleNames.length ? identities[roleNames[0]] || {} : {};
  const run = (baseURL) => runApiPlan(baseURL, plan, { identities, authHeaders });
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
  const fixTasks = backendFixTasks(result.divergences, suite);
  // honest framing: the score is never presented without its coverage + a named Tier-3 residue
  const honest = summarizeRun({ ...suite, steps: candidate }, result.score);
  const report = { checkedAt: new Date().toISOString(), score: result.score, passed: result.passed, total: result.total, coverage: honest.coverage, tier3: honest.tier3, divergences: result.divergences, fixTasks, candidate };
  await fs.mkdir(path.dirname(args.report), { recursive: true });
  await fs.writeFile(args.report, JSON.stringify(report, null, 2));

  console.log(`\nAPI conformance: ${result.passed}/${result.total} checks  →  score ${result.score}`);
  console.log(`  ${honest.summary}`);
  if (honest.tier3.length) for (const t of honest.tier3) console.log(`    Tier-3: ${t}`);
  if (result.divergences.length) {
    console.log("Fix-tasks (repair for the next reconstruction):");
    for (const t of fixTasks.slice(0, 25)) console.log(`  • ${t}`);
    process.exitCode = 1;
  } else {
    console.log("✅ Candidate reproduces all observed backend behavior.");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
