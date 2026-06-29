#!/usr/bin/env node
// Compile a CloneSpec into a single self-contained ONESHOT.md — a complete build recipe
// for recreating the app in ONE pass. It inlines exactly what the 5-layer conformance
// grader checks: compiled CSS (style-token), per-screen HTML skeletons (structural), and
// the API contract + per-screen calls (behavioral). Content-free: placeholder markers,
// structure, style values, and API SHAPES only — never the original site's content.
//
//   node oneshot.js --spec <clonespecDir> --out <ONESHOT.md>

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { treeToSkeleton } from "./lib/skeleton.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// graded + layout-helpful props to compile into CSS (skip width/height/position which
// would over-constrain a responsive rebuild; marginTop is graded so keep it).
const EMIT_PROPS = [
  "display", "appearance", "boxSizing", "flexDirection", "flexWrap", "alignItems", "justifyContent", "gap", "gridTemplateColumns",
  "color", "backgroundColor",
  // emit border width+style (not just color) so positional rules like `tr:last-child td`
  // that drop a border (`border-bottom-width:0px; border-bottom-style:none`) survive — the
  // colors alone don't change, so the removal would otherwise be unexpressible.
  "borderTopWidth", "borderTopStyle", "borderTopColor",
  "borderBottomWidth", "borderBottomStyle", "borderBottomColor",
  "borderRadius", "boxShadow",
  "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "textAlign", "textTransform", "textDecorationLine",
  "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "marginTop",
];
const kebab = (p) => p.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());

// Keep the brief one-shot-able on very large sites: budget the emitted rules by IMPORTANCE.
// Base rules are ranked by element count (how much of the page they paint); a derived
// (positional/contextual) rule inherits its base selector's count, slightly deprioritized,
// and is only kept if its base rule is kept. Focused app sites stay well under the cap and
// are unaffected; a 2000+-rule docs site is trimmed to its load-bearing design system.
const MAX_CSS_RULES = 900;

function budgetRules(stylesheet) {
  const baseCount = new Map();
  for (const r of stylesheet) if (!r.base) baseCount.set(r.selector, r.count || 0);
  const score = (r) => (r.base ? (baseCount.get(r.base) || 0) - 0.5 : r.count || 0);
  if (stylesheet.length <= MAX_CSS_RULES) return { rules: stylesheet, dropped: 0 };
  const ranked = [...stylesheet].sort((a, b) => score(b) - score(a));
  const keptBase = new Set();
  for (const r of ranked.slice(0, MAX_CSS_RULES)) if (!r.base) keptBase.add(r.selector);
  const kept = ranked.slice(0, MAX_CSS_RULES).filter((r) => !r.base || keptBase.has(r.base));
  return { rules: kept, dropped: stylesheet.length - kept.length };
}

function compileCss(stylesheet) {
  const { rules, dropped } = budgetRules(stylesheet);
  const out = [];
  for (const rule of rules) {
    const decls = [];
    for (const p of EMIT_PROPS) {
      const v = rule.styles[p];
      if (v === undefined || v === "" || v === "auto") continue;
      decls.push(`  ${kebab(p)}: ${v};`);
    }
    if (decls.length) out.push(`${rule.selector} {\n${decls.join("\n")}\n}`);
  }
  if (dropped) out.push(`/* ${dropped} low-frequency rules omitted to keep this brief one-shot-able */`);
  return out.join("\n\n");
}

function parseArgs(argv) {
  const a = { spec: path.join(__dirname, "..", "clonespec"), out: null };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--spec") a.spec = argv[++i];
    else if (argv[i] === "--out") a.out = argv[++i];
  }
  if (!a.out) a.out = path.join(a.spec, "ONESHOT.md");
  return a;
}

async function main() {
  const args = parseArgs(process.argv);
  const spec = JSON.parse(await fs.readFile(path.join(args.spec, "clonespec.json"), "utf8"));
  const stylesheet = JSON.parse(await fs.readFile(path.join(args.spec, "stylesheet.json"), "utf8"));
  let suite = { probes: [] };
  try {
    suite = JSON.parse(await fs.readFile(path.join(args.spec, "conformance-suite.json"), "utf8"));
  } catch {
    /* suite optional */
  }

  const L = [];
  L.push(`# ONE-SHOT build brief — clone of \`${spec.target}\``);
  L.push("");
  L.push("Recreate this app in a SINGLE pass from this brief alone. Everything the grader");
  L.push("checks is inlined below. Regenerate ALL content as PLACEHOLDER (generic titles,");
  L.push("lorem text) — `{{text}}`/`{{href}}` mark where placeholder content goes. Reproduce");
  L.push("STRUCTURE, STYLING, and the API CONTRACT exactly.");
  L.push("");
  L.push("CRITICAL fidelity rules (these are what the structural/style layers check):");
  L.push("- Use the EXACT tag shown for every element. `<select>`, `<textarea>`, `<input>`,");
  L.push("  `<option>`, `<button>`, `<a>` are NOT interchangeable — a dropdown is a real");
  L.push("  `<select>` containing `<option>`s; a multiline field is a real `<textarea>`. Never");
  L.push("  substitute one tag for another, and match each element's class list exactly.");
  L.push("- Apply the Compiled CSS to every selector VERBATIM — do not add, drop, or change");
  L.push("  any padding/margin/color. If a selector is in the CSS, your element must match it.");
  L.push("- Reproduce repeated-element COUNTS exactly (the `repeat ×N` markers).");
  L.push("- Emit EXACTLY the skeleton's element set — no MORE, no fewer. Do NOT wrap list");
  L.push("  rows/cells in extra `<a>` links, do NOT add `.error`/error elements to fields the");
  L.push("  skeleton doesn't show one on, do NOT add wrapper `<div>`s. Your element multiset");
  L.push("  must equal the skeleton's. Match each screen's state to its skeleton (a screen");
  L.push("  whose skeleton shows N rows must render N rows for that scenario).");
  L.push("");
  L.push("## Runnability");
  L.push("- One file `server.js`, runnable as `PORT=<n> node server.js`, zero-dependency Node");
  L.push("  stdlib `http` (add `package.json` `{\"private\":true}` if CommonJS).");
  L.push("- Serve the SPA routes (static HTML from the skeletons below) AND a mock API that");
  L.push("  answers the calls each screen makes, in the recovered response SHAPES.");
  L.push("- EMBED the entire Compiled CSS block below VERBATIM in a single `<style>` in the");
  L.push("  `<head>` of every page. Do NOT assume any of it is a browser default and skip it —");
  L.push("  the grader compares resolved computed styles, so the stylesheet must be present.");
  L.push("");
  L.push("## How you are graded (5 layers — optimize for these)");
  L.push("1. **structural** — your DOM's tag + class-name shape and repeated-element counts");
  L.push("   must match the HTML skeletons. (Text content is NOT graded — use placeholders.)");
  L.push("2. **style-token** — each selector's resolved computed styles must match. Use the");
  L.push("   compiled CSS below VERBATIM.");
  L.push("3. **behavioral** — each screen must make the same API calls (same method/path) and");
  L.push("   your mock API must return the same response SHAPES.");
  L.push("4. **pixel-visual / region-visual** — expected to DIVERGE (placeholder content); not");
  L.push("   a target. Just keep layout sane.");
  L.push("");
  L.push("## Routes");
  for (const s of spec.screens) {
    const calls = s.apiCalls && s.apiCalls.length ? ` — fires: ${s.apiCalls.join(", ")}` : "";
    L.push(`- \`${s.route}\` → screen \`${s.id}\`${calls}`);
  }

  L.push("");
  L.push("## Data model");
  for (const e of spec.dataModel) {
    L.push(`\n**${e.name}** (${e.sources[0]})`);
    for (const f of e.fields) L.push(`- \`${f.name}\`: ${f.type}`);
  }

  L.push("");
  L.push("## API contract (serve these from your mock API)");
  for (const ep of spec.apiContract) {
    const q = ep.query.length ? ` (query: ${ep.query.join(", ")})` : "";
    L.push(`\n**${ep.method} ${ep.path}**${q}`);
    if (ep.request) L.push(`- request: \`${ep.request}\``);
    for (const [code, shape] of Object.entries(ep.responses)) L.push(`- ${code}: \`${shape}\``);
  }

  L.push("");
  L.push("## Conformance probes (each screen is tested with EXACTLY these steps — build to them)");
  L.push("Each probe navigates, performs the steps, and the grader snapshots the result. Make");
  L.push("every selector below resolve and every waited-for element appear.");
  for (const pr of suite.probes || []) {
    const steps = (pr.steps || [])
      .map((s) => {
        if (s.action === "goto") return `goto \`${s.path}\``;
        if (s.action === "fill") return `fill \`${s.selector}\` = ${JSON.stringify(s.value ?? "")}`;
        if (s.action === "select") return `select \`${s.selector}\` = ${JSON.stringify(s.value)}`;
        if (s.action === "click") return `click \`${s.selector}\``;
        if (s.action === "waitForSelector") return `wait for \`${s.selector}\`${s.state ? ` (${s.state})` : ""}`;
        return s.action;
      })
      .join(" → ");
    L.push(`- **${pr.id}**${pr.mutates ? " *(mutates — runs on a fresh instance)*" : ""}: ${steps}`);
  }
  L.push("");
  L.push("## Behavior & state details (pin these down — don't improvise)");
  // Seed-state: emit the OBSERVED counts/ids/distributions so the agent seeds exactly right
  // (the create-id and filtered-list probes depend on it), not reverse-engineered from counts.
  const seed = spec.seedState && spec.seedState.collections ? spec.seedState.collections : [];
  if (seed.length) {
    L.push("- **Seed the mock data EXACTLY as observed** (these counts/ids drive the list,");
    L.push("  filter, and create-id probes — match them precisely):");
    for (const c of seed) {
      const dist = Object.entries(c.fieldDistributions || {})
        .map(([f, d]) => `${f}: ${Object.entries(d).map(([v, n]) => `${n}×${v}`).join(", ")}`)
        .join("; ");
      L.push(`  - \`${c.path}\`: seed **${c.total}** item(s)${c.nextId !== undefined ? `, ids 1..${c.total} so the next created id is **${c.nextId}**` : ""}.${dist ? ` Field distribution — ${dist}.` : ""}`);
      for (const o of c.filteredObservations || []) L.push(`    - \`?${o.query}\` must return exactly **${o.count}** item(s).`);
    }
  } else {
    L.push("- **Seed the mock data so each screen's repeated-element COUNTS match its skeleton**");
    L.push("  (the `repeat ×N` markers are authoritative — no API was observed to pin exact counts).");
  }
  // Validation: emit the concrete 422 endpoints, error fields, the exact error element, and
  // the server-side render flow — the thing fresh agents otherwise guess (and capture-fail).
  const val = spec.validation || {};
  if (val.endpoints && val.endpoints.length) {
    L.push("- **Validation (422) — reproduce this flow exactly, or the validation probes can't run:**");
    for (const ep of val.endpoints) L.push(`  - \`${ep.method} ${ep.path}\` with invalid input returns **422** \`${ep.shape}\` (fields: ${ep.fields.join(", ")}).`);
    if (val.errorElements) {
      L.push(`  - Render each field's message into its \`${val.errorElements.selector}\` element` + (val.errorElements.fields.length ? ` (one per field: ${val.errorElements.fields.map((f) => `\`data-error="${f}"\``).join(", ")})` : "") + ". Each starts EMPTY and becomes non-empty only on a 422.");
    }
    if (val.flow) L.push(`  - ${val.flow}`);
  } else {
    L.push("- **Validation:** when a form submits invalid data and the API returns 422, render");
    L.push("  the returned field errors into elements matching `[data-error]`, `.error`, or");
    L.push("  `[aria-invalid]` so they become NON-EMPTY (no 422 was observed to pin the exact flow).");
  }
  L.push("- Positional style rules (`:last-child`, `tr:last-child td`) appear in the Compiled CSS");
  L.push("  where a sibling/last-row differs (e.g. a table's last row dropping its bottom border)");
  L.push("  — apply them as written.");
  L.push("");
  L.push("## Compiled CSS (use verbatim — guarantees the style-token layer)");
  L.push("```css");
  L.push(compileCss(stylesheet));
  L.push("```");

  L.push("");
  L.push("## Per-screen HTML skeletons (reproduce this structure; {{…}} = placeholder)");
  for (const s of spec.screens) {
    let tree;
    try {
      tree = JSON.parse(await fs.readFile(path.join(args.spec, "trees", `${s.id}.json`), "utf8"));
    } catch {
      continue;
    }
    L.push(`\n### \`${s.route}\`  (screen \`${s.id}\`)`);
    L.push("```html");
    L.push(treeToSkeleton(tree));
    L.push("```");
  }
  L.push("");

  await fs.writeFile(args.out, L.join("\n"));
  const bytes = (await fs.stat(args.out)).size;
  console.log(`ONESHOT brief -> ${args.out}`);
  console.log(`  screens: ${spec.screens.length} | css rules: ${stylesheet.length} | endpoints: ${spec.apiContract.length} | size: ${(bytes / 1024).toFixed(1)}KB`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
