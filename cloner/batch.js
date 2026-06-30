#!/usr/bin/env node
// Multi-site BATCH runner — the compute-allocation engine. Runs cloner/run.js over a tiered site
// manifest, N sites concurrently, each under a hard per-site time budget, then aggregates every
// run-record into the ranked gap backlog. The point: chew through many sites unattended and let
// the aggregator tell us where the next fix unlocks the most.
//
//   node cloner/batch.js [--manifest cloner/sites.json] [--tier T2] [--concurrency 2]
//                        [--prep-only] [--grade-only] [--build-cmd "<cmd>"] [--root ~/mb-scratch]
//
// Live sites are crawled READ-ONLY (no --target-cmd) and throttled. Artifacts stay in the
// gitignored scratch root; the campaign summary is content-free.

import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");

function parseArgs(argv) {
  const a = { manifest: path.join(__dirname, "sites.json"), tier: null, concurrency: 2, prepOnly: false, gradeOnly: false, buildCmd: null, root: path.join(os.homedir(), "mb-scratch"), budgetSec: 240 };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--manifest") a.manifest = argv[++i];
    else if (k === "--tier") a.tier = argv[++i];
    else if (k === "--concurrency") a.concurrency = Number(argv[++i]);
    else if (k === "--prep-only") a.prepOnly = true;
    else if (k === "--grade-only") a.gradeOnly = true;
    else if (k === "--build-cmd") a.buildCmd = argv[++i];
    else if (k === "--root") a.root = argv[++i];
    else if (k === "--budget-sec") a.budgetSec = Number(argv[++i]);
  }
  return a;
}

function runSite(site, a, port) {
  const siteDir = path.join(a.root, site.name);
  const args = ["cloner/run.js", "--base", site.base, "--site", site.name, "--site-dir", siteDir, "--tier", site.tier || "T?", "--seed", site.seed || "/", "--max-states", String(site.maxStates || 8), "--throttle", String(site.throttle || 300), "--port", String(port), "--budget-sec", String(site.budgetSec || a.budgetSec)];
  if (site.clickNav) args.push("--click-nav");
  if (site.scroll) args.push("--scroll");
  if (site.auth) args.push("--auth", site.auth);
  if (a.gradeOnly) args.push("--grade-only");
  else if (a.prepOnly) { /* run.js stops at build handoff when no --build-cmd */ }
  else if (a.buildCmd) args.push("--build-cmd", a.buildCmd.replace(/\{siteDir\}/g, siteDir));
  return new Promise((resolve) => {
    const env = { ...process.env, SITE_DIR: siteDir };
    const p = spawn("node", args, { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"], env });
    p.on("exit", (code) => resolve({ name: site.name, tier: site.tier, code }));
    p.on("error", () => resolve({ name: site.name, tier: site.tier, code: -1 }));
  });
}

// bounded-concurrency pool
async function pool(items, n, fn) {
  const results = [];
  let idx = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

async function main() {
  const a = parseArgs(process.argv);
  let manifest = JSON.parse(await fs.readFile(a.manifest, "utf8"));
  let sites = manifest.sites || manifest;
  if (a.tier) sites = sites.filter((s) => s.tier === a.tier);
  if (!sites.length) { console.error("no sites match"); process.exit(1); }
  console.log(`batch: ${sites.length} site(s) × concurrency ${a.concurrency} | mode ${a.gradeOnly ? "grade" : a.prepOnly ? "prep" : a.buildCmd ? "full" : "prep(no build-cmd)"} | budget ${a.budgetSec}s/site`);

  const t0 = Date.now();
  const outcomes = await pool(sites, a.concurrency, (site, i) => runSite(site, a, 5320 + i));
  console.log(`\n${outcomes.map((o) => `${o.name}(${o.tier}):${o.code === 0 ? "ok" : "exit " + o.code}`).join("  ")}`);

  // aggregate every run-record into the ranked backlog
  await new Promise((res) => {
    const g = spawn("node", ["cloner/gaps.js", "--root", a.root], { cwd: ROOT, stdio: ["ignore", "inherit", "inherit"] });
    g.on("exit", res);
  });

  // content-free campaign summary
  const summary = { ranAt: new Date().toISOString(), durationSec: Math.round((Date.now() - t0) / 1000), sites: [] };
  for (const o of outcomes) {
    try {
      const r = JSON.parse(await fs.readFile(path.join(a.root, o.name, "run.json"), "utf8"));
      summary.sites.push({ site: o.name, tier: o.tier, status: r.status, probes: r.grade ? `${r.grade.passed}/${r.grade.total}` : null, layerFailures: r.grade?.layerFailures || {} });
    } catch { summary.sites.push({ site: o.name, tier: o.tier, status: "no-record" }); }
  }
  await fs.writeFile(path.join(a.root, "campaign-summary.json"), JSON.stringify(summary, null, 2));
  console.log(`\ncampaign summary (${summary.durationSec}s) → ${path.join(a.root, "campaign-summary.json")}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
