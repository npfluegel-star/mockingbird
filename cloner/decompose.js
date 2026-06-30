#!/usr/bin/env node
// Per-page DECOMPOSITION for multi-page orchestration. A complex site is one shared SHELL
// (header/nav/footer that recurs across routes) plus N pages, each a route's unique body + the
// API calls it fires. This splits a CloneSpec into that structure so per-page build agents can
// work in parallel (one shell agent + one agent per page), and a stitch step can reassemble
// them into a single server. Built on cloner/lib/layout.js.
//
//   node cloner/decompose.js --spec <clonespec-dir> [--out decomposition.json]

import fs from "node:fs/promises";
import path from "node:path";
import { extractSharedShell, pageBody } from "./lib/layout.js";

// spec = parsed clonespec.json; treesById = { screenId: tree }. Returns { shell, pages }.
export function decompose(spec, treesById) {
  const screens = spec.screens || [];

  // one PAGE per distinct route (multiple probe-states of a route collapse to one page)
  const byRoute = new Map();
  for (const s of screens) {
    const route = s.route || s.id;
    if (!byRoute.has(route)) byRoute.set(route, { route, screenId: s.id, apiCalls: new Set() });
    for (const c of s.apiCalls || []) byRoute.get(route).apiCalls.add(c);
  }

  // extract the shell from ONE tree per route — otherwise a route with several probe-states
  // would make its own body recur across "screens" and be misread as shared chrome.
  const routeTrees = [...byRoute.values()].map((p) => treesById[p.screenId]).filter(Boolean);
  const shell = extractSharedShell(routeTrees);

  const pages = [...byRoute.values()].map((p) => {
    const tree = treesById[p.screenId];
    const body = tree ? pageBody(tree, shell) : [];
    return { route: p.route, screenId: p.screenId, bodyRegions: body.length, apiCalls: [...p.apiCalls] };
  });

  return {
    shell: { regions: shell.shellRegions.map((r) => ({ role: r.role })), sharedAcross: shell.screens, threshold: shell.threshold },
    pages,
    routes: pages.length,
  };
}

async function main() {
  const argv = process.argv;
  let specDir = null, out = null;
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--spec") specDir = argv[++i];
    else if (argv[i] === "--out") out = argv[++i];
  }
  if (!specDir) { console.error("usage: decompose.js --spec <clonespec-dir> [--out file]"); process.exit(2); }
  const spec = JSON.parse(await fs.readFile(path.join(specDir, "clonespec.json"), "utf8"));
  const treesById = {};
  for (const s of spec.screens || []) {
    try { treesById[s.id] = JSON.parse(await fs.readFile(path.join(specDir, "trees", `${s.id}.json`), "utf8")); } catch {}
  }
  const d = decompose(spec, treesById);
  if (out) await fs.writeFile(out, JSON.stringify(d, null, 2));
  console.log(`decomposition: shared shell = [${d.shell.regions.map((r) => r.role).join(", ") || "(none)"}] across ${d.shell.sharedAcross} screens | ${d.routes} page(s):`);
  for (const p of d.pages) console.log(`  ${p.route.padEnd(36)} body-regions ${p.bodyRegions} | ${p.apiCalls.length} api call(s)`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
