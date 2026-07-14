#!/usr/bin/env node
// mockingbird EJECT — turn a recovered contract into a REAL, editable, zero-dep backend project (not
// the generic interpreter): per-resource handlers with the validation written out + TODO logic hooks,
// a schema migration, typedefs, and passing tests. Start a re-platform at 20%, not 0%.
//
//   node cloner/eject.js --spec <clone-api-dir> --out project/
//   node cloner/eject.js --schema-url <openapi> --out project/     # recover, then eject
//   node cloner/eject.js --base <api> --paths /a,/b --out project/

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { ejectProject } from "./lib/codegen.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const a = { spec: null, out: null, target: "", passthrough: [] };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--spec") a.spec = argv[++i];
    else if (k === "--out") a.out = argv[++i];
    else if (k === "--target") a.target = argv[++i];
    else a.passthrough.push(k, ...(k.startsWith("--") && argv[i + 1] && !argv[i + 1].startsWith("--") ? [argv[++i]] : []));
  }
  return a;
}

function resolveCloneApi(a) {
  if (a.spec) return fs.existsSync(path.join(a.spec, "rules.json")) ? a.spec : path.join(a.spec, "clone-api");
  const engine = a.passthrough.includes("--paths") ? "fuse-clone.js" : "deep-crack.js";
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mb-eject-"));
  console.log(`[recover] ${engine} → ${tmp}`);
  execFileSync("node", [path.join(__dirname, engine), ...a.passthrough, "--out", tmp], { stdio: "inherit" });
  return path.join(tmp, "clone-api");
}

function main() {
  const a = parseArgs(process.argv);
  if (!a.out || (!a.spec && !a.passthrough.length)) { console.error("usage: eject.js (--spec <clone-api-dir> | --schema-url <spec> | --base <api> --paths /a,/b) --out project/"); process.exit(2); }

  const cloneApi = resolveCloneApi(a);
  const rules = JSON.parse(fs.readFileSync(path.join(cloneApi, "rules.json"), "utf8"));
  if (!(rules.resources || []).length) { console.error("nothing to eject — 0 writable resources recovered (the spec may be YAML-only with deep nesting, GraphQL-query-only, or read-only)."); process.exit(3); }
  const files = ejectProject(rules, { target: a.target });

  for (const [rel, contents] of Object.entries(files)) {
    const dest = path.join(a.out, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, contents);
  }
  console.log(`ejected ${(rules.resources || []).length} resource(s) → ${a.out}`);
  console.log(`  edit: routes/*.js (handlers) · validate/*.js (recovered rules) · schema.sql (migration)`);
  console.log(`  run:  node ${path.join(a.out, "server.js")}   ·   test: (cd ${a.out} && node --test)`);
}

main();
