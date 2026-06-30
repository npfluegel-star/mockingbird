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
import { extractSharedShell, pageBody, nodeSignature } from "./lib/layout.js";
import { treeToSkeleton } from "./lib/skeleton.js";
import { BODY_MARKER } from "./lib/fragments.js";
import { sectionizeRoute } from "./lib/sections.js";

// per-unit skeleton byte budget — a route whose body exceeds this is split into a page wrapper +
// bounded section units, so no build agent's skeleton exceeds it.
const MAX_UNIT_BYTES = 40000;

const routeId = (r) => "u-" + (r || "root").replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 40) || "u-root";

// Turn a CloneSpec into BUILD UNITS for the accrete-&-stitch pipeline: one SHELL unit (the
// shared chrome, with a BODY_MARKER where page content mounts) + one PAGE unit per route (its
// unique body skeleton). Each unit carries a bounded skeleton an agent reproduces as an HTML
// fragment. Reuses extractSharedShell/pageBody (layout) + treeToSkeleton.
export function buildUnits(spec, treesById) {
  const screens = spec.screens || [];
  const byRoute = new Map();
  for (const s of screens) {
    const r = s.route || s.id;
    if (!byRoute.has(r)) byRoute.set(r, { route: r, screenId: s.id, apiCalls: new Set() });
    for (const c of s.apiCalls || []) byRoute.get(r).apiCalls.add(c);
  }
  const routeTrees = [...byRoute.values()].map((p) => treesById[p.screenId]).filter(Boolean);
  const shell = extractSharedShell(routeTrees);

  // shell unit: render the rep tree's body children in order, shell regions as skeleton and the
  // (first) non-shell region replaced by BODY_MARKER (page content mounts there).
  const rep = routeTrees[0];
  const units = [];
  if (rep) units.push({ id: "u-shell", kind: "shell", anchor: 0, skeleton: shellSkeleton(rep, shell), apiCalls: [] });

  let sectioned = 0;
  for (const p of byRoute.values()) {
    const tree = treesById[p.screenId];
    if (!tree) continue;
    const regions = pageBody(tree, shell);
    const combined = regions.map((r) => treeToSkeleton(r)).join("\n");
    const id = routeId(p.route);
    if (combined.length <= MAX_UNIT_BYTES) {
      units.push({ id, kind: "page", route: p.route, anchor: 0, skeleton: combined, apiCalls: [...p.apiCalls] });
      continue;
    }
    // INTRA-PAGE: section the largest region; small sibling regions ride in the page wrapper.
    const main = [...regions].sort((a, b) => treeToSkeleton(b).length - treeToSkeleton(a).length)[0];
    const r = sectionizeRoute(main, { maxBytes: MAX_UNIT_BYTES });
    if (r.single) {
      units.push({ id, kind: "page", route: p.route, anchor: 0, skeleton: combined, apiCalls: [...p.apiCalls] });
    } else {
      const others = regions.filter((x) => x !== main).map((x) => treeToSkeleton(x)).join("\n");
      units.push({ id, kind: "page", route: p.route, anchor: 0, skeleton: (others ? others + "\n" : "") + r.wrapperSkeleton, apiCalls: [...p.apiCalls] });
      r.sections.forEach((s, i) => units.push({ id: `${id}-s${i}`, kind: "section", route: p.route, anchor: i, skeleton: s.children.map((c) => treeToSkeleton(c)).join("\n") }));
      sectioned++;
    }
  }
  return { units, shellRegions: shell.shellRegions.length, routes: byRoute.size, sectionedRoutes: sectioned };
}

function shellSkeleton(tree, shell) {
  const body = tree.tag === "body" ? tree : tree;
  const lines = [];
  let mounted = false;
  for (const r of body.children || []) {
    if (shell.sharedSignatures.has(nodeSignature(r))) lines.push(treeToSkeleton(r));
    else if (!mounted) { lines.push(BODY_MARKER); mounted = true; }
  }
  if (!mounted) lines.push(BODY_MARKER);
  return lines.join("\n");
}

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
