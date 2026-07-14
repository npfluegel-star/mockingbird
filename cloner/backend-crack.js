#!/usr/bin/env node
// One-command BACKEND-CRACK rep loop. Chains: [optional capture→emit-spec to build a clonespec] →
// api-probe (active battery on an OWNED/isolated instance) → compile-backend (deterministic real
// backend) → api-check (grade) → backend-run.json record. Makes a "rep" cheap: point it at a
// target you own and get a graded, deployable backend + an honest residue record.
//
//   # already have a clonespec (e.g. the fixtures):
//   node cloner/backend-crack.js --spec <clonespecDir> --target-cmd "node fixture-v2/server.js"
//
//   # a real point solution WITH a UI (build the spec by crawling first, probe your OWN instance):
//   node cloner/backend-crack.js --base https://app.example.com --site foo --seed / \
//     --auth session.json --target-cmd "node ./my-instance/server.js"
//
// SAFETY: mutating probes only hit --target-cmd (isolated) or an --authorized/sandbox --base;
// api-probe's enforceSafety refuses live third-party writes. Never point --target-cmd/writes at a
// provider's production data.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function parseArgs(argv) {
  const a = { spec: null, base: null, site: null, seed: "/", auth: null, targetCmd: null, authorized: false, out: null, throttle: 300, maxStates: 8, clickNav: false };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--spec") a.spec = argv[++i];
    else if (k === "--base") a.base = argv[++i];
    else if (k === "--site") a.site = argv[++i];
    else if (k === "--seed") a.seed = argv[++i];
    else if (k === "--auth") a.auth = argv[++i];
    else if (k === "--target-cmd") a.targetCmd = argv[++i];
    else if (k === "--authorized") a.authorized = true;
    else if (k === "--out") a.out = argv[++i];
    else if (k === "--throttle") a.throttle = Number(argv[++i]);
    else if (k === "--max-states") a.maxStates = Number(argv[++i]);
    else if (k === "--click-nav") a.clickNav = true;
    else if (k === "--roles") a.roles = argv[++i];
  }
  if (!a.site && a.base) a.site = a.base.replace(/^https?:\/\//, "").replace(/[^\w.-]+/g, "-").slice(0, 40);
  if (!a.spec) a.spec = path.join(os.homedir(), "mb-scratch", a.site || "backend-target");
  if (!a.out) a.out = path.join(a.spec, "clone-api");
  return a;
}

function sh(cmd, args, { label } = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const p = spawn(cmd, args, { cwd: ROOT, stdio: ["ignore", "inherit", "inherit"] });
    p.on("exit", (code) => resolve({ label, ok: code === 0, code, sec: +((Date.now() - t0) / 1000).toFixed(1) }));
    p.on("error", () => resolve({ label, ok: false, code: -1 }));
  });
}

async function main() {
  const a = parseArgs(process.argv);
  const SD = a.spec;
  fs.mkdirSync(SD, { recursive: true });
  const stages = [];
  const authArgs = a.auth ? ["--auth", a.auth] : [];

  // 1. build the clonespec by crawling the UI (only if we don't already have one and a --base is given)
  const hasSpec = fs.existsSync(path.join(SD, "clonespec.json"));
  if (!hasSpec) {
    if (!a.base) { console.error(`no clonespec.json at ${SD} and no --base to build one. Provide --spec <dir with clonespec.json> or --base <url>.`); process.exit(2); }
    stages.push(await sh("node", ["cloner/explore.js", "--base", a.base, "--seed", a.seed, "--out", path.join(SD, "plan.json"), "--max-states", String(a.maxStates), "--throttle", String(a.throttle), ...authArgs, ...(a.clickNav ? ["--click-nav"] : [])], { label: "explore" }));
    const capArgs = ["cloner/capture.js", "--plan", path.join(SD, "plan.json"), "--label", "original", "--out", path.join(SD, "captures"), "--throttle", String(a.throttle), ...authArgs];
    capArgs.push(a.targetCmd ? "--target-cmd" : "--base", a.targetCmd || a.base);
    stages.push(await sh("node", capArgs, { label: "capture" }));
    stages.push(await sh("node", ["cloner/emit-spec.js", "--capture", path.join(SD, "captures", "original"), "--out", SD], { label: "emit-spec" }));
  }

  // 2. active probe on the OWNED instance → fresh api-suite.json (with discovered)
  const probeArgs = ["cloner/api-probe.js", "--spec", SD, "--out", path.join(SD, "api-suite.json"), ...authArgs, ...(a.roles ? ["--roles", a.roles] : [])];
  if (a.targetCmd) probeArgs.push("--target-cmd", a.targetCmd);
  else { probeArgs.push("--base", a.base, "--allow-mutations"); if (a.authorized) probeArgs.push("--authorized"); } // enforceSafety still gates: sandbox/authorized only, else it downgrades to read-only
  stages.push(await sh("node", probeArgs, { label: "api-probe" }));

  // 3. deterministic compile → real persistent backend
  stages.push(await sh("node", ["cloner/compile-backend.js", "--spec", SD, "--out", a.out], { label: "compile" }));

  // 4. grade the compiled backend (fresh in-memory per run)
  stages.push(await sh("node", ["checker/api-check.js", "--spec", SD, "--target-cmd", `node ${path.join(a.out, "server.js")}`], { label: "grade" }));

  // 5. record
  let rec = { site: a.site || path.basename(SD), spec: SD, out: a.out, target: a.targetCmd || a.base, stages, finishedAt: new Date().toISOString() };
  try {
    const rep = JSON.parse(fs.readFileSync(path.join(SD, "api-conformance-report.json"), "utf8"));
    const suite = JSON.parse(fs.readFileSync(path.join(SD, "api-suite.json"), "utf8"));
    rec.grade = { score: rep.score, passed: rep.passed, total: rep.total, coverage: rep.coverage, tier3Count: (rep.tier3 || []).length, divergences: (rep.divergences || []).length };
    rec.discovered = suite.discovered || {};
    rec.tier3 = rep.tier3 || [];
    rec.status = stages.every((s) => s.ok) ? "graded" : "error";
  } catch (e) { rec.status = "error"; rec.error = String(e.message || e); }
  fs.writeFileSync(path.join(SD, "backend-run.json"), JSON.stringify(rec, null, 2));

  console.log(`\nbackend-crack → ${path.join(SD, "backend-run.json")} | status: ${rec.status}` + (rec.grade ? ` | ${rec.grade.passed}/${rec.grade.total} score ${rec.grade.score}` : ""));
  process.exit(rec.status === "graded" ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
