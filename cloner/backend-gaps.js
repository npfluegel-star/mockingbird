#!/usr/bin/env node
// Backend-behavior GAP AGGREGATOR (the backend analog of cloner/gaps.js). Tails every
// backend-run.json across scratch runs and ranks: (1) recovery gaps — divergence categories the
// compiled backend couldn't reproduce, and (2) TIER-3 residue classes — behavior classes that the
// probe battery can't yet crack, ranked by how many targets they block. The top of the list is
// where deepening the recovery engine (M2/M3) unlocks the most targets. Output is content-free.
//
//   node cloner/backend-gaps.js [--root ~/mb-scratch] [--out docs/backend-gap-backlog.md]

import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

// normalize a Tier-3 residue / divergence string into a stable backend-behavior class
export function categorize(text) {
  const s = String(text).toLowerCase();
  if (/server-derived|computed|derived field/.test(s)) return "computed:unexplained";
  if (/auth|401|403|unauthor|permission|forbidden/.test(s)) return "authz:unmapped";
  if (/write|mutat|create|update|delete/.test(s) && /unprob|not.*(probed|confirm)/.test(s)) return "writes:unprobed";
  if (/transition|state|status.*(flow|machine)/.test(s)) return "workflow:transitions";
  if (/aggregate|rollup|count|sum|total/.test(s)) return "aggregate:rollup";
  if (/side.?effect|cascade|cross-resource|related/.test(s)) return "side-effect:cross-resource";
  if (/filter|sort|search|paginat|page|limit|offset/.test(s)) return "query:semantics";
  if (/shape|keys|body/.test(s)) return "shape:mismatch";
  if (/status \d|expected status|not returned/.test(s)) return "status:mismatch";
  if (/conditional|cross-field|depends|required when/.test(s)) return "validation:conditional";
  return "other";
}

const RULE_KINDS = ["required", "enums", "foreignKeys", "unique", "computed"];

export function aggregate(runs) {
  const cats = new Map();
  const bump = (c, site) => { if (!cats.has(c)) cats.set(c, { category: c, count: 0, sites: new Set() }); const e = cats.get(c); e.count++; if (site) e.sites.add(site); };
  let scored = 0, sumScore = 0;
  const ruleCoverage = Object.fromEntries(RULE_KINDS.map((k) => [k, 0]));
  for (const run of runs || []) {
    const site = run.site;
    for (const t of run.tier3 || []) bump(categorize(t), site);
    for (const d of run.divergenceDetails || []) bump(categorize(d), site);
    if (run.grade && typeof run.grade.score === "number") { scored++; sumScore += run.grade.score; }
    const disc = run.discovered || {};
    for (const k of RULE_KINDS) { const v = disc[k]; if (Array.isArray(v) ? v.length : v && Object.keys(v).length) ruleCoverage[k]++; }
  }
  const ranked = [...cats.values()]
    .map((e) => ({ category: e.category, count: e.count, sites: e.sites.size }))
    .sort((a, b) => b.sites - a.sites || b.count - a.count || a.category.localeCompare(b.category));
  return { ranked, meanScore: scored ? +(sumScore / scored).toFixed(3) : null, scored, ruleCoverage };
}

export function renderBacklog({ ranked, meanScore, scored, ruleCoverage }, { runs = 0 } = {}) {
  const lines = [
    "# Mockingbird — BACKEND recovery gap backlog",
    "",
    `Aggregated across ${runs} backend-crack run(s); mean conformance ${meanScore ?? "n/a"} over ${scored} graded.`,
    "Ranked by targets-blocked — the top class is where deepening the recovery engine unlocks the most.",
    "",
    "## Tier-3 residue / divergence classes (what can't be cracked yet)",
    ...(ranked.length ? ranked.map((r) => `- **${r.category}** — ${r.sites} target(s), ${r.count}×`) : ["- (none recorded)"]),
    "",
    "## Rule-kind recovery coverage (targets where each was discovered)",
    ...RULE_KINDS.map((k) => `- ${k}: ${ruleCoverage[k]}/${runs}`),
    "",
  ];
  return lines.join("\n");
}

async function collectRuns(root) {
  const runs = [];
  let entries = [];
  try { entries = await fs.readdir(root, { withFileTypes: true }); } catch { return runs; }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    try { runs.push(JSON.parse(await fs.readFile(path.join(root, e.name, "backend-run.json"), "utf8"))); } catch {}
  }
  return runs;
}

async function main() {
  const argv = process.argv;
  let root = path.join(os.homedir(), "mb-scratch"), out = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "docs", "backend-gap-backlog.md");
  for (let i = 2; i < argv.length; i++) { if (argv[i] === "--root") root = argv[++i]; else if (argv[i] === "--out") out = argv[++i]; }
  const runs = await collectRuns(root);
  const agg = aggregate(runs);
  const md = renderBacklog(agg, { runs: runs.length });
  await fs.writeFile(out, md);
  console.log(`backend gap backlog (${runs.length} runs, mean score ${agg.meanScore ?? "n/a"}) → ${out}`);
  for (const r of agg.ranked) console.log(`  ${r.sites}\t${r.category}\t(${r.count}×)`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
