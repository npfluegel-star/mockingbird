#!/usr/bin/env node
// Accrete-&-stitch ORCHESTRATOR. Size-triggered: if the one-shot brief fits the budget, use the
// proven one-shot path (run.js). Else decompose into bounded units, emit a tiny per-unit brief,
// let bounded agents build clone/units/*.js, deterministically stitch, and grade — looping on
// the routes still failedToRun until coverage fills.
//
//   node cloner/build-site.js prep  --site-dir <SD>     # buildUnits → unitbriefs/ + manifest
//   node cloner/build-site.js stitch --site-dir <SD> [--port N]  # stitch units → grade → report
//
// The agent dispatch between prep and stitch is driven by Claude (interactive) or a headless
// builder (unattended), same as run.js's build hook.

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { buildUnits } from "./decompose.js";
import { unitBrief } from "./unitbrief.js";
import { stitch } from "./stitch.js";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

async function loadSpec(SD) {
  const spec = JSON.parse(await fs.readFile(path.join(SD, "clonespec", "clonespec.json"), "utf8"));
  const treesById = {};
  for (const s of spec.screens || []) {
    try { treesById[s.id] = JSON.parse(await fs.readFile(path.join(SD, "clonespec", "trees", `${s.id}.json`), "utf8")); } catch {}
  }
  return { spec, treesById };
}

async function prep(SD) {
  const { spec, treesById } = await loadSpec(SD);
  const { units, routes, sectionedRoutes } = buildUnits(spec, treesById);
  const briefDir = path.join(SD, "unitbriefs");
  await fs.mkdir(briefDir, { recursive: true });
  await fs.mkdir(path.join(SD, "clone", "units"), { recursive: true });
  let max = 0;
  const manifest = [];
  for (const u of units) {
    const brief = unitBrief(u);
    max = Math.max(max, brief.length);
    await fs.writeFile(path.join(briefDir, `${u.id}.md`), brief);
    manifest.push({ id: u.id, kind: u.kind, route: u.route || null, briefBytes: brief.length });
  }
  await fs.writeFile(path.join(SD, "units-manifest.json"), JSON.stringify({ routes, sectionedRoutes, units: manifest }, null, 2));
  console.log(`prep: ${units.length} units (${routes} routes, ${sectionedRoutes} sectioned) | max brief ${Math.round(max / 1024)}KB`);
  console.log(`→ dispatch one builder per brief in ${briefDir}/  writing ${path.join(SD, "clone", "units")}/<id>.js`);
  console.log(`then: node cloner/build-site.js stitch --site-dir ${SD}`);
}

function sh(cmd, args, env) {
  return new Promise((res) => { const p = spawn(cmd, args, { cwd: ROOT, stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, ...env } }); p.on("exit", (code) => res(code)); });
}

async function stitchGrade(SD, port) {
  const r = await stitch(SD);
  let units = 0;
  try { units = (await fs.readdir(path.join(SD, "clone", "units"))).filter((f) => f.endsWith(".js")).length; } catch {}
  console.log(`stitched ${units} units → clone/server.js (CSS ${Math.round(r.cssBytes / 1024)}KB embedded once)`);
  const code = await sh("bash", [path.join(ROOT, "scripts", "site-conform.sh"), String(port)], { SITE_DIR: SD });
  try {
    const rep = JSON.parse(await fs.readFile(path.join(SD, "clonespec", "conformance-report.json"), "utf8"));
    const failedToRun = rep.coverage?.probes?.failedToRun || [];
    console.log(`grade: ${rep.summary.passed}/${rep.summary.total} probes | failedToRun: ${failedToRun.length ? failedToRun.join(", ") : "(none — all routes covered)"}`);
    // ACCRETE LOOP targeting: map each failing/uncovered route (from fixTasks, which carry the
    // route) → the route's units, so only those are re-dispatched next pass (coverage accretes;
    // converged routes aren't rebuilt).
    const failRoutes = new Set((rep.fixTasks || []).map((f) => f.route).filter(Boolean));
    if (failRoutes.size) {
      const manifest = JSON.parse(await fs.readFile(path.join(SD, "units-manifest.json"), "utf8"));
      const rebuild = (manifest.units || []).filter((u) => u.route && failRoutes.has(u.route)).map((u) => u.id);
      if (rebuild.length && rebuild.length < (manifest.units || []).length) {
        console.log(`loop: rebuild ONLY these units (briefs in ${path.join(SD, "unitbriefs")}/), then re-run stitch: ${rebuild.join(", ")}`);
      }
    }
  } catch {}
  return code;
}

async function main() {
  const argv = process.argv;
  const mode = argv[2];
  let SD = null, port = 5320;
  for (let i = 3; i < argv.length; i++) { if (argv[i] === "--site-dir") SD = argv[++i]; else if (argv[i] === "--port") port = Number(argv[++i]); }
  if (!SD) { console.error("usage: build-site.js prep|stitch --site-dir <SD> [--port N]"); process.exit(2); }
  if (mode === "prep") await prep(SD);
  else if (mode === "stitch") process.exit(await stitchGrade(SD, port) || 0);
  else { console.error("mode must be prep | stitch"); process.exit(2); }
}

main().catch((e) => { console.error(e); process.exit(1); });
