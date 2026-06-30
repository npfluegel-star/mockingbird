#!/usr/bin/env node
// Cross-run GAP AGGREGATOR. Each site run leaves a run-record (run.json) + conformance report
// whose fixTasks/divergences are overwritten next run. This tails ALL of them into one ranked
// backlog: normalize the per-run prose into stable CATEGORIES, then rank by how many distinct
// SITES each gap blocks (weighted by difficulty tier). The top of the list is where the next
// recovery fix unlocks the most sites — the compute-allocation lever.
//
//   node cloner/gaps.js [--root ~/mb-scratch] [--out docs/gap-backlog.md]
//
// Reads every <root>/<site>/run.json. Output is CONTENT-FREE (categories + counts + tiers only).

import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

// Normalize a fix-task instruction (or api divergence) into a stable category bucket.
export function categorize(text) {
  const s = String(text).toLowerCase();
  if (/behavior off|divergence|api/.test(s) || /\bstatus\b/.test(s)) {
    if (/not returned|404|status \d|expected status/.test(s)) return "behavioral:status-mismatch";
    if (/shape|body|json|keys/.test(s)) return "behavioral:shape-mismatch";
    return "behavioral:other";
  }
  if (/structure off|dice|missing\/short|missing element|short element/.test(s)) return "structural:low-similarity";
  if (/styling off|style|color|font|token/.test(s)) return "style-token:mismatch";
  if (/layout broken|region/.test(s)) return "visual:region-layout";
  if (/visual off|pixels differ/.test(s)) return "visual:pixel-diff";
  if (/selector|could not run|failed to run/.test(s)) return "probe:failed-to-run";
  return "other";
}

const TIER_WEIGHT = { T1: 1, T2: 2, T3: 3, T4: 4, "T?": 1 };
// The visual/region layers diverge BY DESIGN on IP-clean clones (regenerated placeholder content
// → different pixels/flow). They are not recovery gaps, so they rank BELOW the faithfulness
// layers (structural/style-token/behavioral) where compute actually pays off.
const isFaithfulness = (cat) => !/^visual:/.test(cat);

// Aggregate run-records into ranked gap categories.
export function aggregate(runs) {
  const cats = new Map();
  for (const run of runs || []) {
    const tier = run.tier || "T?";
    const instructions = [];
    for (const ft of run.fixTasks || []) for (const ins of ft.instructions || []) instructions.push(ins);
    for (const d of run.divergences || []) instructions.push(d.detail || `${d.kind} ${d.step || ""}`);
    for (const ins of instructions) {
      const c = categorize(ins);
      if (!cats.has(c)) cats.set(c, { category: c, count: 0, sites: new Set(), tiers: new Set() });
      const e = cats.get(c);
      e.count++;
      if (run.site) e.sites.add(run.site);
      e.tiers.add(tier);
    }
  }
  return [...cats.values()]
    .map((e) => {
      const tiers = [...e.tiers].sort();
      const maxW = Math.max(1, ...tiers.map((t) => TIER_WEIGHT[t] || 1));
      return { category: e.category, count: e.count, sites: e.sites.size, tiers, faithfulness: isFaithfulness(e.category), score: e.sites.size * maxW };
    })
    // faithfulness gaps first (real recovery work), then by sites-blocked × tier
    .sort((a, b) => Number(b.faithfulness) - Number(a.faithfulness) || b.score - a.score || b.count - a.count || a.category.localeCompare(b.category));
}

export function renderBacklog(ranked, { runs = 0 } = {}) {
  const lines = [
    "# Mockingbird — recovery gap backlog",
    "",
    `Aggregated across ${runs} run(s). Ranked by sites-blocked × difficulty tier — fix the top`,
    "entry to unlock the most sites. Content-free (categories + counts only).",
    "",
    "| rank | gap category | kind | sites | occurrences | tiers | score |",
    "| ---- | ------------ | ---- | ----- | ----------- | ----- | ----- |",
  ];
  ranked.forEach((r, i) => lines.push(`| ${i + 1} | \`${r.category}\` | ${r.faithfulness ? "faithfulness" : "by-design"} | ${r.sites} sites | ${r.count} | ${r.tiers.join(",")} | ${r.score} |`));
  if (!ranked.length) lines.push("| — | (no gaps recorded) | 0 | 0 | — | 0 |");
  return lines.join("\n") + "\n";
}

async function main() {
  const argv = process.argv;
  let root = path.join(os.homedir(), "mb-scratch");
  let out = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "docs", "gap-backlog.md");
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--root") root = argv[++i];
    else if (argv[i] === "--out") out = argv[++i];
  }
  const runs = [];
  let entries = [];
  try { entries = await fs.readdir(root, { withFileTypes: true }); } catch { console.error(`no scratch root at ${root}`); process.exit(1); }
  for (const d of entries) {
    if (!d.isDirectory()) continue;
    try { runs.push(JSON.parse(await fs.readFile(path.join(root, d.name, "run.json"), "utf8"))); } catch {}
  }
  const ranked = aggregate(runs);
  const md = renderBacklog(ranked, { runs: runs.length });
  await fs.mkdir(path.dirname(out), { recursive: true });
  await fs.writeFile(out, md);
  console.log(`gap backlog (${runs.length} runs, ${ranked.length} categories) → ${out}`);
  for (const r of ranked.slice(0, 8)) console.log(`  ${r.score}\t${r.category}\t(${r.sites} sites, ${r.count}×, ${r.tiers.join(",")})`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
