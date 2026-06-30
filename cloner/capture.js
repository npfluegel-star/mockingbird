#!/usr/bin/env node
// M0 capture harness CLI.
//   node capture.js --plan plans/fixture.json [--base http://localhost:4173] [--out ../captures]
//
// Runs every probe in the plan against the base URL, recording the four streams per
// probe. The same plan can target the original or a clone via --base, which is what
// the conformance loop (M3/M4) relies on.

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { runProbe } from "./lib/recorder.js";
import { runProbeIsolated, orderProbes } from "./lib/target.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const args = { plan: "plans/fixture.json", out: path.join(__dirname, "..", "captures"), base: null, label: null, throttle: 0 };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--plan") args.plan = argv[++i];
    else if (a === "--base") args.base = argv[++i];
    else if (a === "--out") args.out = argv[++i];
    else if (a === "--label") args.label = argv[++i];
    else if (a === "--throttle") args.throttle = Number(argv[++i]) || 0;
    else if (a === "--target-cmd") args.targetCmd = argv[++i];
    else if (a === "--auth") args.auth = argv[++i];
    else if (a === "--scroll") args.scroll = true;
    else if (a === "--help" || a === "-h") {
      console.log("usage: capture.js --plan <file> [--base <url>] [--out <dir>] [--label <name>] [--throttle <ms>] [--target-cmd <cmd>]");
      process.exit(0);
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv);
  const planPath = path.isAbsolute(args.plan) ? args.plan : path.join(process.cwd(), args.plan);
  const plan = JSON.parse(await fs.readFile(planPath, "utf8"));
  const baseURL = (args.base || plan.baseURL || "http://localhost:4173").replace(/\/$/, "");
  const label = args.label || plan.target || "capture";
  const runDir = path.join(args.out, label);
  await fs.mkdir(runDir, { recursive: true });

  console.log(`Mockingbird capture: ${plan.probes.length} probes against ${baseURL}`);
  console.log(`  plan:  ${planPath}`);
  console.log(`  out:   ${runDir}\n`);

  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1100, height: 900 },
    deviceScaleFactor: 1,
    ...(args.auth ? { storageState: args.auth } : {}),
  });
  // H1: if an auth session is supplied, verify it's still valid before capturing — a
  // stale/expired session would otherwise capture login pages as if they were the app.
  if (args.auth) {
    const first = plan.probes.find((p) => p.steps?.some((s) => s.action === "goto")) || plan.probes[0];
    const gotoStep = first?.steps.find((s) => s.action === "goto");
    const probePath = gotoStep ? (gotoStep.path.startsWith("#") ? "/" + gotoStep.path : gotoStep.path) : "/";
    const checkPage = await context.newPage();
    await checkPage.goto(baseURL + probePath, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
    const loggedOut = await checkPage.evaluate(() => !!document.querySelector("input[type=password]")).catch(() => false);
    await checkPage.close();
    if (loggedOut) {
      await context.close();
      await browser.close();
      console.error(`\n✗ session invalid: ${baseURL}${probePath} shows a login form — the auth session is missing or expired.`);
      console.error(`  Re-run login.js to refresh the session, then retry the capture.`);
      process.exit(2);
    }
  }

  const results = [];
  try {
    // read-only probes first (shared server), then mutating ones (isolated)
    for (const probe of orderProbes(plan.probes)) {
      const isolated = probe.mutates && args.targetCmd;
      process.stdout.write(`  • ${probe.id}${probe.mutates ? " [mutates]" : ""} … `);
      const r = isolated
        ? await runProbeIsolated(context, args.targetCmd, probe, runDir, { throttleMs: args.throttle, scroll: args.scroll })
        : await runProbe(context, baseURL, probe, runDir, { throttleMs: args.throttle, scroll: args.scroll });
      results.push(r);
      console.log(r.ok ? `ok (${r.requests} req)${isolated ? " [fresh target]" : ""}` : `FAIL: ${r.error}`);
    }
  } finally {
    await context.close();
    await browser.close();
  }

  const index = {
    target: plan.target,
    baseURL,
    label,
    capturedAt: new Date().toISOString(),
    probeCount: plan.probes.length,
    results,
  };
  await fs.writeFile(path.join(runDir, "index.json"), JSON.stringify(index, null, 2));

  const okCount = results.filter((r) => r.ok).length;
  console.log(`\nDone: ${okCount}/${results.length} probes captured → ${path.join(runDir, "index.json")}`);
  if (okCount < results.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
