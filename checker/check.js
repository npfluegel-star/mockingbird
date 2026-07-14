#!/usr/bin/env node
// M3 Conformance Checker + M4 fix-task emitter.
//   node check.js --suite ../clonespec/conformance-suite.json --golden ../captures/original \
//                 --base http://localhost:5173 --out ../captures/clone --report ../clonespec/conformance-report.json
//
// Replays the conformance suite against the running CLONE, captures the same four
// streams, and grades each probe against the GOLDEN capture on three layers. Emits a
// conformance report and a list of targeted fix-tasks (the input to cub's next round).

import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { runProbe } from "../cloner/lib/recorder.js";
import { runProbeIsolated, orderProbes } from "../cloner/lib/target.js";
import { stripAdNodes } from "../cloner/lib/styles.js";
import { structuralDiff, visualDiff, behavioralDiff, styleTokenDiff, regionVisualDiff } from "./lib/diff.js";
import { gradeCrossPage } from "./lib/crosspage.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const a = {
    suite: path.join(__dirname, "..", "clonespec", "conformance-suite.json"),
    golden: path.join(__dirname, "..", "captures", "original"),
    base: "http://localhost:5173",
    out: path.join(__dirname, "..", "captures", "clone"),
    report: path.join(__dirname, "..", "clonespec", "conformance-report.json"),
    visualTolerance: 0.02,
    structuralThreshold: 0.9,
  };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--suite") a.suite = argv[++i];
    else if (k === "--golden") a.golden = argv[++i];
    else if (k === "--base") a.base = argv[++i];
    else if (k === "--out") a.out = argv[++i];
    else if (k === "--report") a.report = argv[++i];
    else if (k === "--visual-tolerance") a.visualTolerance = Number(argv[++i]);
    else if (k === "--structural-threshold") a.structuralThreshold = Number(argv[++i]);
    else if (k === "--target-cmd") a.targetCmd = argv[++i];
    else if (k === "--region-threshold") a.regionThreshold = Number(argv[++i]);
  }
  return a;
}

async function readJson(p) {
  return JSON.parse(await fs.readFile(p, "utf8"));
}

function fixTaskFor(probe, layers) {
  const notes = [];
  for (const l of layers) {
    if (l.pass) continue;
    if (l.layer === "structural")
      notes.push(`Structure off (Dice ${l.score} < ${l.threshold}). Missing/short elements: ${(l.missing || []).map((m) => `${m.sig}(want ${m.golden}, have ${m.clone})`).join(", ") || "—"}.`);
    if (l.layer === "style-token")
      notes.push(`Styling off: ${(l.mismatches || []).map((m) => `${m.selector} ${m.prop} want ${m.golden} got ${m.clone}`).join("; ")}.`);
    if (l.layer === "region-visual")
      notes.push(`Layout broken in region(s): ${(l.worstRegions || []).filter((r) => r.ratio > (l.threshold || 0.5)).map((r) => `${r.selector} @[${r.rect}] ${Math.round(r.ratio * 100)}% off`).join("; ")}.`);
    if (l.layer === "visual")
      notes.push(`Visual off (${Math.round(l.mismatchRatio * 100)}% pixels differ, tol ${l.tolerance * 100}%).${l.sizeMismatch ? ` Size mismatch golden=${l.sizeMismatch.golden} clone=${l.sizeMismatch.clone}.` : ""}`);
    if (l.layer === "behavioral")
      notes.push(`Behavior off: ${(l.failures || []).map((f) => `${f.call} — ${f.issue}${f.golden ? ` (want ${f.golden}, got ${f.clone})` : ""}`).join("; ")}.`);
  }
  return { probe: probe.id, screen: probe.name, route: probe.steps.find((s) => s.action === "goto")?.path, instructions: notes };
}

async function main() {
  const args = parseArgs(process.argv);
  const suite = await readJson(args.suite);
  const baseURL = args.base.replace(/\/$/, "");

  console.log(`Conformance check: ${suite.probes.length} probes against clone ${baseURL}`);
  console.log(`  golden: ${args.golden}\n`);

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 1 });
  const probeReports = [];
  const pageByRoute = new Map(); // route -> { goldenTree, cloneTree } (one per route, for cross-page)
  try {
    for (const probe of orderProbes(suite.probes)) {
      // 1. capture the clone for this probe (mutating probes get a fresh, isolated target)
      const cap =
        probe.mutates && args.targetCmd
          ? await runProbeIsolated(context, args.targetCmd, probe, args.out)
          : await runProbe(context, baseURL, probe, args.out);
      const cloneDir = path.join(args.out, probe.id);
      const goldenDir = path.join(args.golden, probe.id);

      if (!cap.ok || !existsSync(path.join(cloneDir, "tree.json"))) {
        probeReports.push({ id: probe.id, name: probe.name, pass: false, error: cap.error || "capture failed", layers: [] });
        console.log(`  ✗ ${probe.id}  — capture failed: ${cap.error || "unknown"}`);
        continue;
      }

      // 2. diff three layers against golden
      const [goldenTreeRaw, cloneTreeRaw, goldenNet, cloneNet, goldenMeta] = await Promise.all([
        readJson(path.join(goldenDir, "tree.json")),
        readJson(path.join(cloneDir, "tree.json")),
        readJson(path.join(goldenDir, "network.json")),
        readJson(path.join(cloneDir, "network.json")),
        readJson(path.join(goldenDir, "meta.json")).catch(() => null),
      ]);
      // the captured page's own origin host — the behavioral grade holds the clone accountable
      // only for first-party (same-site) calls, never cross-origin third-party infra.
      let primaryHost = null;
      try { primaryHost = goldenMeta && goldenMeta.finalUrl ? new URL(goldenMeta.finalUrl).host : null; } catch {}
      // strip ad/consent DOM from both sides so injected third-party nodes (which a clone
      // never reproduces) don't floor structural or pollute the style-token comparison
      const goldenTree = stripAdNodes(goldenTreeRaw);
      const cloneTree = stripAdNodes(cloneTreeRaw);
      // retain one (golden, clone) tree pair per ROUTE for the cross-page consistency grade
      const route = (probe.steps.find((s) => s.action === "goto") || {}).path || probe.id;
      if (!pageByRoute.has(route)) pageByRoute.set(route, { goldenTree, cloneTree });
      const structural = structuralDiff(goldenTree, cloneTree, args.structuralThreshold);
      const styleToken = styleTokenDiff(goldenTree, cloneTree);
      const visual = visualDiff(path.join(goldenDir, "screenshot.png"), path.join(cloneDir, "screenshot.png"), args.visualTolerance);
      delete visual._diffPng; // keep report JSON-clean
      const region = regionVisualDiff(goldenTree, path.join(goldenDir, "screenshot.png"), path.join(cloneDir, "screenshot.png"), { regionThreshold: args.regionThreshold });
      const behavioral = behavioralDiff(goldenNet, cloneNet, primaryHost);

      const layers = [structural, styleToken, visual, region, behavioral];
      const pass = layers.every((l) => l.pass);
      probeReports.push({ id: probe.id, name: probe.name, pass, layers });
      const mark = pass ? "✓" : "✗";
      console.log(
        `  ${mark} ${probe.id.padEnd(22)} struct ${structural.score} | style ${styleToken.score} | visual ${visual.score} | region ${region.score} | behav ${behavioral.score}`
      );
    }
  } finally {
    await context.close();
    await browser.close();
  }

  const passed = probeReports.filter((r) => r.pass).length;
  const fixTasks = probeReports
    .filter((r) => !r.pass)
    .map((r) => {
      const probe = suite.probes.find((p) => p.id === r.id);
      if (r.error) {
        return {
          probe: r.id,
          screen: r.name,
          route: probe?.steps.find((s) => s.action === "goto")?.path,
          instructions: [
            `Probe could not run against the clone: ${r.error}`,
            `The clone is missing an element/selector this probe drives. Reproduce the original's element ids/selectors and screen structure so the probe can execute. Probe steps: ${JSON.stringify(probe?.steps)}`,
          ],
        };
      }
      return fixTaskFor(probe, r.layers || []);
    });

  // coverage accounting: echo the spec's CRUD/endpoint analysis (sibling of the suite)
  // and report which probes could not even run against the clone (uncovered behavior).
  let specCoverage = null;
  try {
    const specPath = path.join(path.dirname(args.suite), "clonespec.json");
    specCoverage = JSON.parse(await fs.readFile(specPath, "utf8")).coverage || null;
  } catch {
    /* spec not alongside suite — coverage omitted */
  }
  const failedToRun = probeReports.filter((r) => r.error).map((r) => r.id);

  // cross-page consistency: the shared shell (header/nav/footer) must be structurally identical
  // on every route — an invariant the per-route loop above can't see. Only meaningful multi-page.
  let crossPage = null;
  const pages = [...pageByRoute.entries()];
  if (pages.length >= 2) {
    crossPage = gradeCrossPage(pages.map(([, p]) => p.goldenTree), pages.map(([, p]) => p.cloneTree), { routes: pages.map(([r]) => r) });
    if (!crossPage.pass) {
      fixTasks.push({
        probe: "<cross-page>", screen: "shared shell", route: null,
        instructions: crossPage.failures.map((f) =>
          f.kind === "shell-inconsistent"
            ? `Shared ${f.role} dropped on ${f.droppedOn}/${f.expectedOn} routes where the original shows it — build it once as a shared layout so every such route renders it identically.`
            : `Route coverage: only ${f.screens}/${f.routes} discovered routes have a clone screen.`),
      });
    }
    console.log(`  cross-page: ${crossPage.pass ? "✓" : "✗"} shell identical across ${pages.length} routes (${crossPage.shellRegions} shared region(s))`);
  }

  const report = {
    target: suite.target,
    cloneBase: baseURL,
    checkedAt: new Date().toISOString(),
    summary: { total: probeReports.length, passed, failed: probeReports.length - passed },
    coverage: {
      spec: specCoverage,
      probes: { total: probeReports.length, ranAndGraded: probeReports.length - failedToRun.length, failedToRun },
    },
    probes: probeReports,
    crossPage,
    fixTasks,
  };
  await fs.mkdir(path.dirname(args.report), { recursive: true });
  await fs.writeFile(args.report, JSON.stringify(report, null, 2));

  console.log(`\n${passed}/${probeReports.length} probes conform → ${args.report}`);
  if (passed < probeReports.length) {
    console.log(`\nFix-tasks for next cub round:`);
    for (const ft of fixTasks) console.log(`  • [${ft.probe}] ${ft.instructions.join(" ")}`);
    process.exitCode = 1;
  } else {
    console.log(`\n✅ Clone conforms to the original on all probes (structural + pixel-visual + behavioral).`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
