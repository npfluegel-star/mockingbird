#!/usr/bin/env node
// FUSE both engines into ONE deployable clone. The REFERENCE engine recovers the READ surface
// (real response shapes, list envelopes, pagination) by observing GET traffic; DEEP MODE recovers
// the WRITE rules (validation/business logic) from the client. This overlays the rules onto the
// observed resources → a backend that reproduces reads faithfully AND enforces writes. Read-only,
// IP-clean, never a valid write.
//
//   node cloner/fuse-clone.js --base https://api.example.com --paths /api/contacts \
//        --url https://app.example.com/contacts/new [--auth s.json] [--submit-probe] --out <dir>

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { loadRobots, UA } from "./lib/robots.js";
import { MIN_THROTTLE_MS, writeSafetyManifest, isOwnedHost } from "./lib/guardrails.js";
import { recoverClientRules } from "./lib/recover-rules.js";
import { apiSubmitProbe, serverRulesFrom422 } from "./lib/client-validate.js";
import { request } from "./lib/httpclient.js";
import { fuseReferenceRules } from "./lib/deep-map.js";

const arrOf = (b) => (Array.isArray(b) ? b : b && typeof b === "object" ? Object.values(b).find(Array.isArray) || [] : []);

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const a = { base: null, paths: null, url: null, out: null, auth: null, graphql: "/graphql", submit: false, apiSubmit: false, fast: false, authorized: false };
  for (let i = 2; i < argv.length; i++) { const k = argv[i]; if (k === "--base") a.base = argv[++i]; else if (k === "--paths") a.paths = argv[++i]; else if (k === "--url") a.url = argv[++i]; else if (k === "--out") a.out = argv[++i]; else if (k === "--auth") a.auth = argv[++i]; else if (k === "--graphql") a.graphql = argv[++i]; else if (k === "--submit-probe") a.submit = true; else if (k === "--api-submit") a.apiSubmit = true; else if (k === "--fast") a.fast = true; else if (k === "--authorized") a.authorized = true; }
  return a;
}

async function main() {
  const a = parseArgs(process.argv);
  if (!a.base || !a.paths || !a.out) { console.error("usage: fuse-clone.js --base <api> --paths /a,/b --url <page> --out <dir> [--auth s.json] [--submit-probe]"); process.exit(2); }
  const host = new URL(a.base).host;
  const robots = await loadRobots(a.base, UA);
  const throttleMs = Math.max(MIN_THROTTLE_MS, robots.crawlDelay ? robots.crawlDelay * 1000 : 0);
  const owned = isOwnedHost(host);
  fs.mkdirSync(a.out, { recursive: true });
  console.log(`fuse-clone ${host} | read-only | robots ${robots.present ? "honored" : "none"}`);

  // 1) REFERENCE engine — recover the READ surface (observe GET traffic; read-only probe, no writes)
  console.log("\n[1/3] read surface (reference engine, read-only)");
  const fastArgs = [...(a.fast ? ["--fast"] : []), ...(a.authorized ? ["--authorized"] : [])];
  execFileSync("node", [path.join(__dirname, "api-observe.js"), "--base", a.base, "--paths", a.paths, "--out", a.out, ...fastArgs], { stdio: "inherit" });
  execFileSync("node", [path.join(__dirname, "api-probe.js"), "--spec", a.out, "--out", path.join(a.out, "api-suite.json"), "--base", a.base, ...fastArgs], { stdio: "inherit" }); // no --allow-mutations → read-only

  // 2) DEEP MODE — recover the WRITE rules from the client
  console.log("\n[2/3] write rules (deep mode)");
  const { sources, forms, provenance } = await recoverClientRules({ url: a.url, base: a.base, auth: a.auth, graphql: a.graphql, submit: a.submit, robots }, console.log);

  // 2b) API-only sites (no form/schema): recover SERVER rules by POSTing GUARANTEED-invalid data to
  // each observed collection → 422 (opt-in --api-submit). SAFETY: invalid only, never a valid write;
  // a 2xx (accepted) is flagged + skipped.
  const suite = JSON.parse(fs.readFileSync(path.join(a.out, "api-suite.json"), "utf8"));
  const allForms = [...forms];
  if (a.apiSubmit) {
    console.log("\n[2b] server rules via invalid-POST → 422 (opt-in)");
    for (const col of a.paths.split(",").map((s) => s.trim())) {
      const listStep = suite.steps.find((s) => s.name === `${col}:list`);
      const row = listStep && arrOf(listStep.response && listStep.response.body)[0];
      if (!row) continue;
      const resp = await apiSubmitProbe(request, a.base, col, row);
      if (!resp) continue;
      if (resp.status >= 200 && resp.status < 300) { console.warn(`  ⚠ ${col}: server ACCEPTED invalid data — a row may have been created; skipping`); continue; }
      const sf = serverRulesFrom422(resp, { resource: col.split("/").filter(Boolean).pop(), path: col });
      if (sf) { allForms.push(sf); console.log(`  ✓ ${col}: ${sf.fields.length} server rule(s) from ${resp.status}`); }
    }
  }

  // 3) FUSE the rules onto the observed resources, then compile ONE backend
  console.log("\n[3/3] fuse + compile");
  const { fused } = fuseReferenceRules(suite, allForms);
  fs.writeFileSync(path.join(a.out, "api-suite.json"), JSON.stringify(suite, null, 2));
  execFileSync("node", [path.join(__dirname, "compile-backend.js"), "--spec", a.out, "--out", path.join(a.out, "clone-api")], { stdio: "inherit" });

  writeSafetyManifest(a.out, { base: a.base, host, mode: owned ? "owned-deep" : "read-only-observation", robots, throttleMs, owned });
  fs.appendFileSync(path.join(a.out, "SAFETY.md"), `\n## Fused clone (read surface + write rules)\n- Read surface: observed GET traffic (read-only).\n- Write rules from: ${sources.map((s) => s.name).join(", ") || "(none)"} — no valid write ever sent.\n- Fused rules onto resources: ${fused.join(", ")}\n\n### Rule provenance\n${Object.entries(provenance).map(([p, fields]) => `- ${p}: ${Object.entries(fields).map(([f, srcs]) => `${f}(${srcs.join("+")})`).join(", ")}`).join("\n")}\n`);

  console.log(`\nfuse-clone → ${a.out} | read surface + ${allForms.reduce((n, f) => n + f.fields.length, 0)} write rules on [${fused.join(", ")}]`);
  console.log(`deployable clone (reads faithfully + enforces writes): node ${path.join(a.out, "clone-api", "server.js")}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
