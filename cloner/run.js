#!/usr/bin/env node
// mockingbird <url> — the one-command auto-runner. Chains the pipeline end-to-end into a
// SITE_DIR and produces a structured run-record (run.json) the gap aggregator can ingest:
//
//   explore → capture → emit-spec → oneshot → [build clone/server.js] → site-conform → run.json
//
// The deterministic stages + grade + record are pure script; only the BUILD needs an agent:
//   --build-cmd "<cmd>"   runs an (unattended) builder, e.g. a headless `claude -p`, then grades.
//   (omitted)             stops after oneshot and prints the build handoff; dispatch a builder to
//                         write $SITE_DIR/clone/server.js from ONESHOT.md, then: run.js --grade-only
//
// Live sites are READ-ONLY by default; pass --target-cmd to capture mutations against an isolated
// instance (the only safe place to mutate). Artifacts land in a gitignored scratch SITE_DIR.

import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");

// a one-shot brief bigger than this strains a single builder (fidelity drops); above it we
// auto-switch to ACCRETE — decompose into bounded units + deterministic stitch.
const ACCRETE_THRESHOLD = 200 * 1024;

function parseArgs(argv) {
  const a = { base: null, site: null, siteDir: null, serveCmd: null, targetCmd: null, seed: "/", maxStates: 8, clickNav: false, scroll: false, auth: null, throttle: 300, tier: "T?", buildCmd: null, port: 5320, budgetSec: 0, allowDelete: false, gradeOnly: false, noGrade: false };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--base") a.base = argv[++i];
    else if (k === "--site") a.site = argv[++i];
    else if (k === "--site-dir") a.siteDir = argv[++i];
    else if (k === "--serve-cmd") a.serveCmd = argv[++i];
    else if (k === "--target-cmd") a.targetCmd = argv[++i];
    else if (k === "--seed") a.seed = argv[++i];
    else if (k === "--max-states") a.maxStates = Number(argv[++i]);
    else if (k === "--click-nav") a.clickNav = true;
    else if (k === "--scroll") a.scroll = true;
    else if (k === "--auth") a.auth = argv[++i];
    else if (k === "--throttle") a.throttle = Number(argv[++i]);
    else if (k === "--tier") a.tier = argv[++i];
    else if (k === "--build-cmd") a.buildCmd = argv[++i];
    else if (k === "--port") a.port = Number(argv[++i]);
    else if (k === "--budget-sec") a.budgetSec = Number(argv[++i]);
    else if (k === "--allow-delete") a.allowDelete = true;
    else if (k === "--grade-only") a.gradeOnly = true;
    else if (k === "--no-grade") a.noGrade = true;
    else if (!a.base && /^https?:\/\//.test(k)) a.base = k;
  }
  if (!a.site && a.base) a.site = a.base.replace(/^https?:\/\//, "").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  if (!a.siteDir) a.siteDir = path.join(os.homedir(), "mb-scratch", a.site || "site");
  return a;
}

const nowSec = () => Number(process.hrtime.bigint() / 1000000n) / 1000;

// run a child to completion; capture timing; optional hard timeout (the per-stage budget).
function run(cmd, args, { timeoutSec = 0, label } = {}) {
  return new Promise((resolve) => {
    const t0 = nowSec();
    const p = spawn(cmd, args, { cwd: ROOT, stdio: ["ignore", "inherit", "inherit"] });
    let timer = null;
    if (timeoutSec > 0) timer = setTimeout(() => { try { p.kill("SIGKILL"); } catch {} }, timeoutSec * 1000);
    p.on("exit", (code, signal) => {
      if (timer) clearTimeout(timer);
      resolve({ label, ok: code === 0, code, signal, sec: +(nowSec() - t0).toFixed(1) });
    });
    p.on("error", () => resolve({ label, ok: false, code: -1, sec: +(nowSec() - t0).toFixed(1) }));
  });
}

function waitUp(base, tries = 80) {
  return new Promise((resolve) => {
    let n = 0;
    const tick = () => {
      const req = http.get(base, (res) => { res.destroy(); resolve(true); });
      req.on("error", () => (++n >= tries ? resolve(false) : setTimeout(tick, 250)));
      req.setTimeout(2000, () => req.destroy());
    };
    tick();
  });
}

async function main() {
  const a = parseArgs(process.argv);
  if (!a.gradeOnly && !a.base) { console.error("usage: run.js <url> [--site name] [--serve-cmd ..] [--target-cmd ..] [--build-cmd ..] [--grade-only]"); process.exit(2); }
  await fs.mkdir(a.siteDir, { recursive: true });
  const SD = a.siteDir;
  const rec = { site: a.site, base: a.base, tier: a.tier, startedAt: new Date().toISOString(), stages: [], status: "running" };
  const deadline = a.budgetSec ? nowSec() + a.budgetSec : 0;
  const left = () => (deadline ? Math.max(5, Math.ceil(deadline - nowSec())) : 0);

  let serveProc = null;
  const stopServe = () => { if (serveProc) try { serveProc.kill("SIGKILL"); } catch {} };

  try {
    if (!a.gradeOnly) {
      // optional: start the target server locally (a live URL is already up)
      if (a.serveCmd) {
        const [c, ...rest] = a.serveCmd.split(" ");
        serveProc = spawn(c, rest, { cwd: ROOT, stdio: "ignore", env: { ...process.env } });
        const up = await waitUp(a.base);
        if (!up) throw new Error(`serve-cmd did not come up at ${a.base}`);
      }
      const authArgs = a.auth ? ["--auth", a.auth] : [];
      // 1. explore (read-only on live; --allow-delete only for isolated/authorized)
      const exploreArgs = ["cloner/explore.js", "--base", a.base, "--seed", a.seed, "--out", path.join(SD, "plan.json"), "--max-states", String(a.maxStates), "--throttle", String(a.throttle), ...authArgs];
      if (a.clickNav) exploreArgs.push("--click-nav");
      if (a.scroll) exploreArgs.push("--scroll");
      if (a.allowDelete) exploreArgs.push("--allow-delete");
      rec.stages.push(await run("node", exploreArgs, { label: "explore", timeoutSec: left() }));

      // 2. capture the golden (isolated target for mutations via --target-cmd, else read-only live)
      const capArgs = ["cloner/capture.js", "--plan", path.join(SD, "plan.json"), "--label", "original", "--out", path.join(SD, "captures"), "--throttle", String(a.throttle), ...authArgs];
      if (a.targetCmd) capArgs.push("--target-cmd", a.targetCmd); else capArgs.push("--base", a.base);
      rec.stages.push(await run("node", capArgs, { label: "capture", timeoutSec: left() }));
      stopServe();

      // 3. emit-spec  4. oneshot
      rec.stages.push(await run("node", ["cloner/emit-spec.js", "--capture", path.join(SD, "captures", "original"), "--out", path.join(SD, "clonespec")], { label: "emit-spec", timeoutSec: left() }));

      // fail fast: an empty capture (bad URL, blocked site, render timeout) yields a 0-screen
      // spec — don't waste a build agent on a vacuous brief.
      try {
        const cs = JSON.parse(await fs.readFile(path.join(SD, "clonespec", "clonespec.json"), "utf8"));
        if (!(cs.screens || []).length) {
          rec.status = "capture-failed";
          await writeRecord(SD, rec);
          console.error(`\n✗ capture produced 0 screens — aborting before build (check the URL / site reachability / render wait). See ${path.join(SD, "captures", "original", "index.json")}.`);
          return;
        }
      } catch { /* spec unreadable — let oneshot surface it */ }

      rec.stages.push(await run("node", ["cloner/oneshot.js", "--spec", path.join(SD, "clonespec"), "--out", path.join(SD, "clonespec", "ONESHOT.md")], { label: "oneshot", timeoutSec: left() }));

      // 4.5 SIZE-TRIGGER: a brief too big for a reliable one-shot → ACCRETE (decompose into
      // bounded units; a deterministic stitch assembles them at grade time).
      let accrete = false;
      try {
        const briefSize = (await fs.stat(path.join(SD, "clonespec", "ONESHOT.md"))).size;
        if (briefSize > ACCRETE_THRESHOLD) {
          accrete = true;
          rec.mode = "accrete";
          rec.stages.push(await run("node", ["cloner/build-site.js", "prep", "--site-dir", SD], { label: "decompose", timeoutSec: left() }));
        }
      } catch {}

      // 5. BUILD
      if (a.buildCmd) {
        const [c, ...rest] = a.buildCmd.split(" ");
        rec.stages.push(await run(c, rest, { label: "build", timeoutSec: left() }));
      } else {
        rec.status = "awaiting-build";
        await writeRecord(SD, rec);
        if (accrete) console.log(`\n── BUILD NEEDED (ACCRETE: brief too big for one-shot) ──\nDispatch one builder per brief in ${path.join(SD, "unitbriefs")}/ → ${path.join(SD, "clone", "units")}/<id>.js\nThen grade (auto-stitches):  node cloner/run.js --grade-only --site-dir ${SD} --port ${a.port} --tier ${a.tier} --site ${a.site}`);
        else console.log(`\n── BUILD NEEDED ──\nDispatch a fresh builder to write ${path.join(SD, "clone", "server.js")} from:\n  ${path.join(SD, "clonespec", "ONESHOT.md")}\nThen grade:  node cloner/run.js --grade-only --site-dir ${SD} --port ${a.port} --tier ${a.tier} --site ${a.site}`);
        return;
      }
    }

    // 6. GRADE — an accrete clone (clone/units/*.js present) is deterministically STITCHED first.
    if (!a.noGrade) {
      try {
        const units = (await fs.readdir(path.join(SD, "clone", "units"))).filter((f) => f.endsWith(".js"));
        if (units.length) rec.stages.push(await run("node", ["cloner/stitch.js", "--site-dir", SD], { label: "stitch", timeoutSec: left() }));
      } catch {}
      const grade = await run("bash", [path.join(ROOT, "scripts", "site-conform.sh"), String(a.port)], { label: "grade", timeoutSec: left() });
      rec.stages.push(grade);
    }
  } catch (e) {
    rec.error = String(e.message || e);
  } finally {
    stopServe();
  }

  await summarize(SD, rec);
  rec.finishedAt = new Date().toISOString();
  rec.status = rec.error ? "error" : rec.grade ? "graded" : rec.status;
  await writeRecord(SD, rec);
  console.log(`\nrun-record → ${path.join(SD, "run.json")}  | status: ${rec.status}` + (rec.grade ? ` | probes ${rec.grade.passed}/${rec.grade.total}` : ""));
  process.exit(rec.grade && rec.grade.failed > 0 ? 1 : 0);
}

// fold the conformance report into the run-record (per-layer failure tally for the gap aggregator)
async function summarize(SD, rec) {
  try {
    const r = JSON.parse(await fs.readFile(path.join(SD, "clonespec", "conformance-report.json"), "utf8"));
    const layerFail = {};
    for (const p of r.probes || []) for (const l of p.layers || []) if (!l.pass) layerFail[l.layer] = (layerFail[l.layer] || 0) + 1;
    rec.grade = { total: r.summary?.total, passed: r.summary?.passed, failed: r.summary?.failed, coverage: r.coverage?.probes, layerFailures: layerFail };
    rec.fixTasks = r.fixTasks || [];
  } catch {}
}

async function writeRecord(SD, rec) {
  await fs.writeFile(path.join(SD, "run.json"), JSON.stringify(rec, null, 2));
}

// site-conform reads SITE_DIR from env — set it for the whole process
process.env.SITE_DIR = process.env.SITE_DIR || parseArgs(process.argv).siteDir;
main().catch((e) => { console.error(e); process.exit(1); });
