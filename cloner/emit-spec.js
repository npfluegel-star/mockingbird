#!/usr/bin/env node
// M1: turn raw captures into a CloneSpec + ConformanceSuite + a build brief for cub.
//   node emit-spec.js --capture ../captures/original --out ../clonespec
//
// Everything here is deterministic aggregation of observed data. The output is the
// single clean handoff contract cub consumes (M2), and the oracle the Conformance
// Checker grades against (M3/M4).

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildApiContract, buildDataModel, renderType } from "./lib/infer.js";
import { recoverStylesheet, recoverDesignTokens, pruneTree } from "./lib/styles.js";
import { inferSeedState, inferValidation } from "./lib/observe.js";
import { computeOracleHashes } from "./lib/oracle.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const args = { capture: path.join(__dirname, "..", "captures", "original"), out: path.join(__dirname, "..", "clonespec") };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--capture") args.capture = argv[++i];
    else if (argv[i] === "--out") args.out = argv[++i];
  }
  return args;
}

// route for a screen: prefer the SPA hash, else the path, from the probe's goto + finalUrl
function routeOf(meta) {
  try {
    const u = new URL(meta.finalUrl);
    if (u.hash) return u.hash.replace(/^#/, "");
  } catch {}
  const goto = meta.steps.find((s) => s.action === "goto");
  return goto ? goto.path : "/";
}

function describeInteractions(meta) {
  const edges = [];
  for (const s of meta.steps) {
    if (s.action === "click") edges.push({ trigger: `click ${s.selector}` });
    else if (s.action === "select") edges.push({ trigger: `select ${s.selector} = ${s.value}` });
    else if (s.action === "fill") edges.push({ trigger: `fill ${s.selector}` });
  }
  return edges;
}

async function main() {
  const args = parseArgs(argv());
  const index = JSON.parse(await fs.readFile(path.join(args.capture, "index.json"), "utf8"));
  const probes = [];
  const trees = [];
  const allNetwork = [];

  for (const r of index.results) {
    if (!r.ok) continue;
    const dir = path.join(args.capture, r.id);
    const meta = JSON.parse(await fs.readFile(path.join(dir, "meta.json"), "utf8"));
    const tree = JSON.parse(await fs.readFile(path.join(dir, "tree.json"), "utf8"));
    const network = JSON.parse(await fs.readFile(path.join(dir, "network.json"), "utf8"));
    probes.push({ meta, tree, network, dir });
    trees.push(tree);
    allNetwork.push(...network);
  }

  // ---- assemble the spec ----
  // drop non-app traffic (static assets, i18n bundles, CDN/analytics/Cloudflare) so they
  // don't pollute the API contract or get mistaken for data entities (e.g. en.json).
  const appNetwork = allNetwork.filter((e) => isAppEndpoint(e.url));
  const apiContract = buildApiContract(appNetwork);
  const apiEntities = buildDataModel(apiContract);
  // when there's no API to recover entities from (static HTML), infer them from repeated
  // component structure in the DOM instead
  const domEntities = inferEntitiesFromDom(trees);
  const dataModel = apiEntities.length ? apiEntities : domEntities;
  const entitySource = apiEntities.length ? "api" : domEntities.length ? "dom" : "none";
  const stylesheet = recoverStylesheet(trees);
  const designTokens = recoverDesignTokens(trees);
  // pin seed-state (counts/ids/filter distributions) and the 422 validation flow so the
  // one-shot brief doesn't leave a fresh agent to guess them (the validation capture-fails).
  const seedState = inferSeedState(appNetwork);
  const validation = inferValidation(appNetwork, trees);

  const screens = probes.map((p) => ({
    id: p.meta.id,
    name: p.meta.name,
    route: routeOf(p.meta),
    interactions: describeInteractions(p.meta),
    apiCalls: p.network.map((n) => `${n.method} ${n.url} -> ${n.status}`),
    screenshot: `reference/${p.meta.id}.png`,
    componentTree: pruneTree(p.tree),
  }));

  const coverage = buildCoverage(apiContract, screens);
  const gaps = coverage.crudGaps
    .flatMap((g) => g.missing.map((v, i) => `${g.collection}: ${v} not observed by any probe (suggest: ${g.suggestedProbes[i]}).`))
    .concat("Server-side business rules only partially observed: only inputs the probes actually sent were tested.");

  const cloneSpec = {
    version: "0.1",
    target: index.target,
    generatedFrom: args.capture,
    fidelityBar: "pixel-faithful",
    screens: screens.map(({ componentTree, ...s }) => s), // tree stored separately, large
    dataModel,
    apiContract: apiContract.map((ep) => ({
      method: ep.method,
      path: ep.path,
      query: ep.query,
      request: ep.requestShape ? renderType(ep.requestShape) : null,
      responses: Object.fromEntries(Object.entries(ep.responses).map(([k, v]) => [k, renderType(v)])),
    })),
    entitySource,
    designTokens,
    seedState,
    validation,
    coverage,
    gaps,
  };

  // ---- conformance suite: the replayable probes + pointer to the golden capture ----
  const conformanceSuite = {
    version: "0.1",
    target: index.target,
    golden: path.relative(args.out, args.capture),
    baseURLPlaceholder: "<clone base url>",
    probes: probes.map((p) => ({ id: p.meta.id, name: p.meta.name, mutates: p.meta.mutates || false, steps: p.meta.steps })),
  };

  // ---- write outputs ----
  await fs.rm(args.out, { recursive: true, force: true });
  await fs.mkdir(path.join(args.out, "reference"), { recursive: true });
  await fs.mkdir(path.join(args.out, "trees"), { recursive: true });
  await fs.writeFile(path.join(args.out, "clonespec.json"), JSON.stringify(cloneSpec, null, 2));
  await fs.writeFile(path.join(args.out, "conformance-suite.json"), JSON.stringify(conformanceSuite, null, 2));
  await fs.writeFile(path.join(args.out, "stylesheet.json"), JSON.stringify(stylesheet, null, 2));
  for (const s of screens) {
    await fs.writeFile(path.join(args.out, "trees", `${s.id}.json`), JSON.stringify(s.componentTree, null, 2));
    await fs.copyFile(path.join(args.capture, s.id, "screenshot.png"), path.join(args.out, "reference", `${s.id}.png`));
  }
  await fs.writeFile(path.join(args.out, "SPEC.md"), buildBrief(cloneSpec, stylesheet));

  // oracle integrity manifest: hashes of the golden + suite so conform.sh can refuse to
  // grade if ground truth is edited after the fact (a worker must not tamper to pass).
  const oracle = computeOracleHashes(path.join(args.out, "conformance-suite.json"), args.capture);
  await fs.writeFile(path.join(args.out, "oracle-manifest.json"), JSON.stringify({ ...oracle, goldenDir: args.capture, note: "verified by checker/verify-oracle.js before grading" }, null, 2));

  console.log(`CloneSpec emitted -> ${args.out}`);
  console.log(`  screens:      ${cloneSpec.screens.length}`);
  console.log(`  entities:     ${dataModel.map((e) => e.name).join(", ") || "(none)"} [source: ${entitySource}]`);
  console.log(`  endpoints:    ${apiContract.length}`);
  console.log(`  style rules:  ${stylesheet.length}`);
  console.log(`  colors:       ${designTokens.colors.length}`);
  console.log(`  coverage:     ${coverage.collections.length} collection(s), ${coverage.crudGaps.reduce((n, g) => n + g.missing.length, 0)} CRUD gap(s)`);
  console.log(`  gaps:         ${gaps.length}`);
}

// Coverage accounting: turn "what was observed" into an explicit number with named
// gaps. For each REST collection, report which standard CRUD verbs were exercised by a
// probe and which were not, with a suggested probe for each gap — so coverage is a
// measurable thing, not a footnote.
const STANDARD_VERBS = ["GET-list", "GET-one", "POST", "PUT", "DELETE"];

function suggestProbe(collection, verb) {
  switch (verb) {
    case "GET-list": return `GET ${collection}`;
    case "GET-one": return `GET ${collection}/:id`;
    case "POST": return `POST ${collection} (create)`;
    case "PUT": return `PUT ${collection}/:id (update)`;
    case "DELETE": return `DELETE ${collection}/:id`;
    default: return `${verb} ${collection}`;
  }
}

// Is this a real APP API endpoint, vs static assets / i18n bundles / CDN+analytics infra?
function isAppEndpoint(urlPath) {
  const p = (urlPath || "").split("?")[0];
  if (/^\/cdn-cgi\//i.test(p)) return false; // Cloudflare / CDN infrastructure
  if (/\/(assets|i18n|locales?|static)\//i.test(p)) return false; // bundles, translations
  if (/\.(js|mjs|css|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|map)$/i.test(p)) return false; // asset files
  if (/\/(rum|analytics|telemetry|beacon|collect|pixel|gtag|gtm)(\/|$)/i.test(p)) return false; // analytics
  return true;
}

function buildCoverage(apiContract, screens) {
  const collections = new Map(); // collection -> Set(verb)
  for (const ep of apiContract) {
    const isItem = ep.path.endsWith("/:id");
    const collection = isItem ? ep.path.slice(0, -"/:id".length) : ep.path;
    if (!collections.has(collection)) collections.set(collection, new Set());
    const verbs = collections.get(collection);
    if (ep.method === "GET") verbs.add(isItem ? "GET-one" : "GET-list");
    else verbs.add(ep.method); // POST / PUT / DELETE / PATCH
  }
  const crudGaps = [];
  for (const [collection, verbs] of collections) {
    const missing = STANDARD_VERBS.filter((v) => !verbs.has(v));
    if (missing.length)
      crudGaps.push({ collection, observed: [...verbs].sort(), missing, suggestedProbes: missing.map((v) => suggestProbe(collection, v)) });
  }
  return {
    endpointsObserved: apiContract.map((ep) => `${ep.method} ${ep.path}`),
    collections: [...collections.keys()],
    crudGaps,
    screensProbed: { count: screens.length, routes: screens.map((s) => s.route) },
  };
}

// ---- DOM-derived entity inference ----
// When no API exists, recover an entity from repeated component structure: a selector
// that appears many times with a semantic class and children is a "component"; its inner
// elements become fields. Stores field name + inferred TYPE only (no verbatim content).
const GENERIC_CLASS = /^(col|row|container|container-fluid|wrapper|inner|content|clearfix|active|item|page|page_inner|alert|btn|nav|navbar|hidden|pull|text|thumbnail|image_container|product_price|h\d)$|^(col|row)-/;

function selOf(node) {
  return node.classes && node.classes.length ? "." + [...node.classes].sort().join(".") : node.tag;
}
function isSemantic(node) {
  return !!(node.classes && node.classes.length && node.classes.some((c) => !GENERIC_CLASS.test(c)));
}
function fieldFor(n) {
  const cls = (n.classes || []).join(" ").toLowerCase();
  if (/price/.test(cls)) return { name: "price", type: "text<price>" };
  if (/(star|rating)/.test(cls)) return { name: "rating", type: "enum" };
  if (/(stock|avail)/.test(cls)) return { name: "availability", type: "text" };
  if (n.tag === "img") return { name: "image", type: "image" };
  if (/(title|name|heading)/.test(cls)) return { name: "title", type: "text" };
  if ((n.tag === "h1" || n.tag === "h2" || n.tag === "h3") && n.text) return { name: "title", type: "text" };
  if (n.tag === "a" && n.text) return { name: "title", type: "text" };
  // generic fallback: a text-bearing cell/leaf (so class-less rows still yield fields)
  if (n.text && ["td", "span", "p", "li", "dd", "div"].includes(n.tag)) {
    const tok = (n.classes || []).map((c) => c.split(/[-_]/)[0]).find((t) => t && !GENERIC_CLASS.test(t));
    return { name: tok || n.tag, type: "text" };
  }
  return null;
}
function extractFields(item) {
  const fields = [];
  const seen = new Set();
  (function walk(n) {
    const f = fieldFor(n);
    if (f && !seen.has(f.name)) {
      seen.add(f.name);
      fields.push(f);
    }
    for (const c of n.children || []) walk(c);
  })(item);
  return fields.slice(0, 8);
}
function entityName(node) {
  const c = (node.classes || []).find((x) => !GENERIC_CLASS.test(x)) || node.tag;
  const base = c.replace(/[-_](pod|item|card|cell|entry|box|tile|wrapper)$/i, "").replace(/[-_].*$/, "");
  return base.charAt(0).toUpperCase() + base.slice(1);
}
function inferEntitiesFromDom(trees) {
  const candidates = [];

  // Path 1: class-bearing components repeated anywhere (e.g. 20× article.product_pod,
  // each inside its own wrapper so they aren't siblings) — global selector grouping.
  const bySelector = new Map();
  for (const tree of trees)
    (function walk(n) {
      const s = selOf(n);
      if (!bySelector.has(s)) bySelector.set(s, []);
      bySelector.get(s).push(n);
      for (const c of n.children || []) walk(c);
    })(tree);
  for (const [sel, nodes] of bySelector) {
    if (nodes.length < 3) continue;
    const rep = nodes[0];
    if (!isSemantic(rep) || !(rep.children && rep.children.length)) continue;
    candidates.push({ source: `DOM: ${nodes.length}× ${sel}`, count: nodes.length, rep });
  }

  // Path 2: CLASS-LESS repeated siblings under a common parent (e.g. tbody > tr rows,
  // ul > li) — these have no semantic class but are a real collection.
  for (const tree of trees)
    (function walk(parent) {
      const groups = new Map();
      for (const ch of parent.children || []) {
        const sig = ch.tag + "|" + (ch.classes || []).slice().sort().join(".");
        if (!groups.has(sig)) groups.set(sig, []);
        groups.get(sig).push(ch);
      }
      for (const members of groups.values()) {
        const rep = members[0];
        if (members.length >= 3 && !isSemantic(rep) && rep.children && rep.children.length) {
          candidates.push({ source: `DOM siblings: ${members.length}× ${parent.tag}>${rep.tag}`, count: members.length, rep, classless: true });
        }
      }
      for (const ch of parent.children || []) walk(ch);
    })(tree);

  candidates.sort((a, b) => b.count - a.count);

  const entities = [];
  const seenNames = new Set();
  for (const cand of candidates) {
    const fields = extractFields(cand.rep);
    if (fields.length < 2) continue;
    const name = cand.classless && !isSemantic(cand.rep) ? rowName(cand.rep) : entityName(cand.rep);
    if (seenNames.has(name)) continue;
    seenNames.add(name);
    entities.push({ name, sources: [cand.source], fields });
    if (entities.length >= 2) break; // the most-repeated component ranks first; cap noise
  }
  return entities;
}
function rowName(node) {
  if (node.tag === "tr") return "Row";
  if (node.tag === "li") return "Item";
  return node.tag.charAt(0).toUpperCase() + node.tag.slice(1);
}

function buildBrief(spec, stylesheet) {
  const L = [];
  L.push(`# Build brief: clone of \`${spec.target}\``);
  L.push("");
  L.push(`Fidelity bar: **${spec.fidelityBar}**. Reproduce observed functionality, workflows, and data model. Regenerate styling to match the recovered stylesheet. Do not copy any branding/logos verbatim — match structure and behavior.`);
  L.push("");
  L.push(`This spec was recovered purely by observing the running app from the outside. Build a working clone that satisfies every screen, endpoint, and conformance probe below. The Conformance Checker will replay the probes against your build and grade structural + visual + behavioral match against the captured originals.`);
  L.push("");
  L.push(`## Data model`);
  for (const e of spec.dataModel) {
    L.push(`\n### ${e.name}`);
    L.push(`Source: ${e.sources.join("; ")}`);
    for (const f of e.fields) L.push(`- \`${f.name}\`: ${f.type}`);
  }
  L.push(`\n## API contract`);
  for (const ep of spec.apiContract) {
    const q = ep.query.length ? ` (query: ${ep.query.join(", ")})` : "";
    L.push(`\n**${ep.method} ${ep.path}**${q}`);
    if (ep.request) L.push(`- request: \`${ep.request}\``);
    for (const [code, shape] of Object.entries(ep.responses)) L.push(`- ${code}: \`${shape}\``);
  }
  L.push(`\n## Screens`);
  for (const s of spec.screens) {
    L.push(`\n### ${s.name}  (\`${s.route}\`)`);
    L.push(`- reference screenshot: \`${s.screenshot}\``);
    L.push(`- component tree: \`trees/${s.id}.json\``);
    if (s.apiCalls.length) L.push(`- API calls on load: ${s.apiCalls.join(", ")}`);
    if (s.interactions.length) L.push(`- interactions: ${s.interactions.map((i) => i.trigger).join("; ")}`);
  }
  L.push(`\n## Design tokens`);
  L.push(`- colors (by frequency): ${spec.designTokens.colors.slice(0, 12).map((c) => c.value).join(", ")}`);
  L.push(`- font sizes: ${spec.designTokens.typography.sizes.join(", ")}`);
  L.push(`- font family: ${spec.designTokens.typography.families[0]}`);
  L.push(`- spacing scale: ${spec.designTokens.spacingScale.join(", ")}`);
  L.push(`- radii: ${spec.designTokens.radii.join(", ")}`);
  L.push(`- shadows: ${spec.designTokens.shadows.join(" | ") || "none"}`);
  L.push(`\nThe full recovered selector->style stylesheet is in \`stylesheet.json\` (${stylesheet.length} rules). Use it to reproduce pixel-faithful CSS.`);
  L.push(`\n## Known gaps (not observed — implement sensibly, do not block)`);
  for (const g of spec.gaps) L.push(`- ${g}`);
  L.push("");
  return L.join("\n");
}

// process.argv shim kept tiny so the file reads top-down
function argv() {
  return process.argv;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
