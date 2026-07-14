#!/usr/bin/env node
// mockingbird SNAPSHOT — freeze a target's recovered CONTRACT to a stable, comparable JSON file (for
// contract-drift diffing / a CI gate). Takes a prebuilt --spec clone-api dir, or recovers first.
//
//   node cloner/snapshot.js --spec <clone-api-dir>            [--out contract.json]
//   node cloner/snapshot.js --schema-url <openapi>            [--out contract.json]
//   node cloner/snapshot.js --base <api> --paths /a,/b        [--out contract.json]

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { snapshotContract } from "./lib/contract.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const a = { spec: null, out: null, passthrough: [] };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--spec") a.spec = argv[++i];
    else if (k === "--out") a.out = argv[++i];
    else a.passthrough.push(k, ...(k.startsWith("--") && argv[i + 1] && !argv[i + 1].startsWith("--") ? [argv[++i]] : []));
  }
  return a;
}

function resolveRules(a) {
  let dir = a.spec;
  if (!dir) {
    const engine = a.passthrough.includes("--paths") ? "fuse-clone.js" : "deep-crack.js";
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mb-snap-"));
    execFileSync("node", [path.join(__dirname, engine), ...a.passthrough, "--out", tmp], { stdio: "inherit" });
    dir = path.join(tmp, "clone-api");
  } else if (!fs.existsSync(path.join(dir, "rules.json"))) dir = path.join(dir, "clone-api");
  return JSON.parse(fs.readFileSync(path.join(dir, "rules.json"), "utf8"));
}

const a = parseArgs(process.argv);
if (!a.spec && !a.passthrough.length) { console.error("usage: snapshot.js (--spec <clone-api-dir> | --schema-url <spec> | --base <api> --paths /a,/b) [--out contract.json]"); process.exit(2); }
const contract = snapshotContract(resolveRules(a));
const json = JSON.stringify(contract, null, 2);
if (a.out) { fs.writeFileSync(a.out, json); console.error(`contract snapshot → ${a.out} (${Object.keys(contract.resources).length} resources)`); }
else process.stdout.write(json + "\n");
